import { randomUUID } from 'node:crypto'
import { existsSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { BrowserWindow, net, session, WebContentsView, type Rectangle, type Session } from 'electron'
import type { BrowserTab } from '../shared/types'
import { inside, isSecret, toRel } from './rules'
import type { Store } from './store'

export const LOCAL = 'ck-local'

interface Entry {
  tab: BrowserTab
  view: WebContentsView | null
  local: boolean
}

export class Browser {
  private tabs = new Map<string, Entry>()
  private active: string | null = null
  private bounds: Rectangle = { x: 0, y: 0, width: 0, height: 0 }
  private visible = false

  constructor(
    private window: BrowserWindow,
    private store: Store,
    private notify: (tabs: BrowserTab[], active: string | null) => void
  ) {
    const web = session.fromPartition('persist:web')
    const local = session.fromPartition('persist:local')
    this.harden(web)
    this.harden(local)
    local.protocol.handle(LOCAL, (request) => this.serve(request))
    local.webRequest.onBeforeRequest({ urls: [`${LOCAL}://*/*`] }, (details, callback) => {
      if (details.resourceType === 'mainFrame') return callback({})
      callback({ cancel: !details.frame?.url.startsWith(`${LOCAL}://${new URL(details.url).host}/`) })
    })
    for (const row of store.db.all('SELECT * FROM tabs ORDER BY position')) this.register(row.id, row.project_id, row.url, row.title)
  }

  private harden(target: Session) {
    const allowed = new Set(['fullscreen', 'clipboard-sanitized-write'])
    target.setPermissionRequestHandler((_contents, permission, callback) => callback(allowed.has(permission)))
    target.setPermissionCheckHandler((_contents, permission) => allowed.has(permission))
  }

  private async serve(request: Request) {
    const url = new URL(request.url)
    const folder = this.store.getProject(url.hostname)?.folder
    if (!folder || request.method !== 'GET') return new Response('Projeto indisponível', { status: 404 })
    try {
      const root = realpathSync(folder)
      let path = join(root, decodeURIComponent(url.pathname))
      if (statSync(path).isDirectory()) path = join(path, 'index.html')
      path = realpathSync(path)
      if (!inside(root, path) || isSecret(toRel(root, path))) return new Response('Acesso negado', { status: 403 })
      return await net.fetch(pathToFileURL(path).toString(), { bypassCustomProtocolHandlers: true })
    } catch {
      return new Response('Arquivo não encontrado', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
    }
  }

  private register(id: string, projectId: string | null, url: string, title: string) {
    const entry: Entry = {
      tab: { id, projectId, url, title, loading: false, canBack: false, canForward: false, error: null }, view: null, local: url.startsWith(LOCAL + ':')
    }
    this.tabs.set(id, entry)
    return entry
  }

  normalize(input: string, projectId: string | null) {
    const text = input.trim()
    if (!text) throw new Error('Informe um endereço.')
    if (isAbsolute(text) || /^[a-z]:[\\/]/i.test(text)) return this.localUrl(text, projectId)
    if (/^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(text)) return `http://${text}`
    const url = /^[a-z][\w+.-]*:\/\//i.test(text) ? text : `https://${text}`
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      throw new Error('O endereço informado não é válido.')
    }
    if (!['http:', 'https:', `${LOCAL}:`].includes(parsed.protocol)) throw new Error('O navegador aceita http, https e páginas HTML do projeto.')
    return parsed.toString()
  }

  localUrl(path: string, projectId: string | null) {
    const projects = this.store.projects()
    const project = projects.find((p) => p.id === projectId && p.folder && inside(p.folder, path)) ?? projects.find((p) => p.folder && inside(p.folder, path))
    if (!project?.folder || !existsSync(path)) throw new Error('O arquivo HTML precisa estar na pasta de um projeto.')
    return `${LOCAL}://${project.id}/${toRel(project.folder, path).split('/').map(encodeURIComponent).join('/')}`
  }

  open(input: string, projectId: string | null) {
    const url = this.normalize(input, projectId)
    const entry = this.register(randomUUID(), projectId, url, '')
    this.persist()
    this.activate(entry.tab.id)
    return entry.tab.id
  }

  openOrFocus(input: string, projectId: string | null) {
    const url = this.normalize(input, projectId)
    const found = [...this.tabs.values()].find((entry) => entry.tab.projectId === projectId && entry.tab.url === url)
    if (!found) return this.open(url, projectId)
    this.activate(found.tab.id)
    return found.tab.id
  }

  private mount(entry: Entry) {
    const { tab } = entry
    entry.local = tab.url.startsWith(LOCAL + ':')
    const view = new WebContentsView({
      webPreferences: { partition: entry.local ? 'persist:local' : 'persist:web', sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false }
    })
    entry.view = view
    view.setBackgroundColor('#ffffff')
    view.setVisible(false)
    this.window.contentView.addChildView(view)
    const contents = view.webContents
    const update = () => {
      if (contents.isDestroyed()) return
      tab.canBack = contents.navigationHistory.canGoBack()
      tab.canForward = contents.navigationHistory.canGoForward()
      this.layout()
      this.emit()
    }
    const guard = (event: { preventDefault: () => void }, url: string) => {
      const scheme = url.split(':')[0]
      if (!['http', 'https', LOCAL].includes(scheme)) return event.preventDefault()
      if ((scheme === LOCAL) !== entry.local) {
        event.preventDefault()
        if (scheme !== LOCAL) setImmediate(() => this.navigate(tab.id, url))
      }
    }
    contents.on('will-navigate', (event) => guard(event, event.url))
    contents.on('will-redirect', (event) => event.isMainFrame && guard(event, event.url))
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/.test(url) || (entry.local && url.startsWith(LOCAL + ':'))) setImmediate(() => this.open(url, tab.projectId))
      return { action: 'deny' }
    })
    contents.on('did-start-loading', () => ((tab.loading = true), update()))
    contents.on('did-stop-loading', () => ((tab.loading = false), update()))
    contents.on('page-title-updated', (_event, title) => {
      tab.title = title
      this.remember(tab)
      update()
    })
    const visited = (url: string) => {
      tab.url = url
      tab.error = null
      this.remember(tab)
      update()
    }
    contents.on('did-navigate', (_event, url) => visited(url))
    contents.on('did-navigate-in-page', (_event, url, main) => main && visited(url))
    contents.on('did-fail-load', (_event, code, _description, url, main) => {
      if (!main || code === -3) return
      tab.url = url || tab.url
      tab.error = code === -102 ? 'O servidor não respondeu. Inicie-o e recarregue.' : code === -106 || code === -105 ? 'Sem conexão com este endereço. A URL ficou guardada.' : 'Não foi possível abrir esta página.'
      this.remember(tab)
      update()
    })
    contents.on('render-process-gone', () => ((tab.error = 'A página parou de responder.'), update()))
    contents.loadURL(tab.url).catch(() => {})
  }

  private remember(tab: BrowserTab) {
    if (tab.projectId) this.store.db.run('UPDATE projects SET last_url = ?, last_title = ? WHERE id = ?', tab.url, tab.title, tab.projectId)
    this.persist()
  }

  private persist() {
    this.store.db.tx(() => {
      this.store.db.run('DELETE FROM tabs')
      let position = 0
      for (const { tab } of this.tabs.values()) {
        if (tab.projectId && !this.store.db.get('SELECT 1 FROM projects WHERE id = ?', tab.projectId)) tab.projectId = null
        this.store.db.run('INSERT INTO tabs VALUES(?,?,?,?,?)', tab.id, tab.projectId, tab.url, tab.title, position++)
      }
    })
  }

  private unmount(entry: Entry) {
    if (!entry.view) return
    this.window.contentView.removeChildView(entry.view)
    entry.view.webContents.close()
    entry.view = null
  }

  activate(id: string) {
    const entry = this.tabs.get(id)
    if (!entry) return
    this.active = id
    if (!entry.view) this.mount(entry)
    this.layout()
    this.emit()
  }

  navigate(id: string, input: string) {
    const entry = this.tabs.get(id)
    if (!entry) return
    const url = this.normalize(input, entry.tab.projectId)
    entry.tab.url = url
    entry.tab.error = null
    if (entry.view && entry.local === url.startsWith(LOCAL + ':')) entry.view.webContents.loadURL(url).catch(() => {})
    else {
      this.unmount(entry)
      this.mount(entry)
    }
    this.layout()
    this.emit()
  }

  command(id: string, action: 'voltar' | 'avancar' | 'recarregar' | 'parar') {
    const entry = this.tabs.get(id)
    if (!entry) return
    const contents = entry.view?.webContents
    if (!contents) return this.activate(id)
    if (action === 'voltar') contents.navigationHistory.goBack()
    if (action === 'avancar') contents.navigationHistory.goForward()
    if (action === 'parar') contents.stop()
    if (action === 'recarregar') {
      if (entry.tab.error) this.navigate(id, entry.tab.url)
      else contents.reload()
    }
  }

  assign(id: string, projectId: string | null) {
    const entry = this.tabs.get(id)
    if (!entry) return
    entry.tab.projectId = projectId
    this.remember(entry.tab)
    this.emit()
  }

  closeTab(id: string) {
    const entry = this.tabs.get(id)
    if (!entry) return
    const order = [...this.tabs.keys()]
    const index = order.indexOf(id)
    this.unmount(entry)
    this.tabs.delete(id)
    this.persist()
    if (this.active === id) {
      this.active = null
      const next = order[index + 1] ?? order[index - 1]
      if (next) this.activate(next)
    }
    this.emit()
  }

  place(bounds: Rectangle, visible: boolean) {
    this.bounds = {
      x: Math.round(bounds.x), y: Math.round(bounds.y), width: Math.max(0, Math.round(bounds.width)), height: Math.max(0, Math.round(bounds.height))
    }
    this.visible = visible
    this.layout()
  }

  private layout() {
    for (const [id, entry] of this.tabs) {
      if (!entry.view) continue
      const show = this.visible && id === this.active && !entry.tab.error
      if (show) entry.view.setBounds(this.bounds)
      entry.view.setVisible(show)
    }
  }

  async capture(id: string) {
    const entry = this.tabs.get(id)
    if (!entry?.view || entry.tab.error) throw new Error('Abra a página antes de capturar.')
    const image = await entry.view.webContents.capturePage()
    if (image.isEmpty()) throw new Error('A página ainda não tem conteúdo visível.')
    return { png: image.toPNG(), url: entry.tab.url, title: entry.tab.title || entry.tab.url }
  }

  list() {
    return { tabs: [...this.tabs.values()].map((entry) => ({ ...entry.tab })), active: this.active }
  }

  private emit() {
    const { tabs, active } = this.list()
    this.notify(tabs, active)
  }

  reset() {
    for (const entry of this.tabs.values()) this.unmount(entry)
    this.tabs.clear()
    this.active = null
    for (const row of this.store.db.all('SELECT * FROM tabs ORDER BY position')) this.register(row.id, row.project_id, row.url, row.title)
    this.emit()
  }
}
