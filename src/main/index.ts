import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, watch, writeFileSync, type FSWatcher } from 'node:fs'
import { extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Worker } from 'node:worker_threads'
import {
  app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, net, Notification, protocol, screen, session, shell, Tray, type Rectangle
} from 'electron'
import type { BrowserTab, EntityType, ImportChoice, IndexStatus, NoteInput, Project, SearchQuery, Settings, TaskInput } from '../shared/types'
import { createBackup, restoreBackup } from './backup'
import { Browser, LOCAL } from './browser'
import { toCalendar } from './calendar'
import { Database } from './db'
import { loadDemo, removeDemo } from './demo'
import { Github, localHistory } from './github'
import { isFolder } from './identity'
import { fileKind, isIgnoredDir, isSecret, TEXT_LIMIT } from './rules'
import { localDay, Store } from './store'

const started = Date.now()
const SCHEME = 'ck'
const root = join(__dirname, '..')
const startHidden = process.argv.includes('--oculto')

protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  { scheme: LOCAL, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
])

app.setAppUserModelId('br.com.gustavo.atelieck')
app.setPath('userData', process.env.ATELIE_DADOS || join(app.getPath('appData'), 'AtelieCK'))
if (!app.requestSingleInstanceLock()) app.exit(0)

let store: Store
let github: Github
let browser: Browser
let indexer: Worker
let main: BrowserWindow
let quick: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false
let quickFromMain = false
let shortcutError: string | null = null
let readyMs = 0
let indexStatus: IndexStatus = { running: false, project: null, done: 0, queued: 0, error: null }
const watchers = new Map<string, { folder: string; watcher: FSWatcher }>()

const icon = (name: string) => nativeImage.createFromPath(join(root, 'renderer', 'marca', name))

function send(channel: string, payload?: unknown) {
  for (const window of [main, quick]) if (window && !window.isDestroyed()) window.webContents.send('ck-event', channel, payload)
}

function changed() {
  send('dados')
}

function show(route?: { to: string; id?: string }) {
  if (main.isMinimized()) main.restore()
  main.show()
  main.focus()
  if (route) send('rota', route)
}

function secure(window: BrowserWindow) {
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())
}

const preferences = { preload: join(root, 'preload', 'index.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false }

function createMain() {
  const area = screen.getPrimaryDisplay().workAreaSize
  main = new BrowserWindow({
    width: Math.min(1440, area.width), height: Math.min(900, area.height), minWidth: 900, minHeight: 600, show: false, title: 'Ateliê CK',
    backgroundColor: '#0b0e12', icon: icon('icone.png'), autoHideMenuBar: true, titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#e8edf0', height: 40 }, webPreferences: preferences
  })
  secure(main)
  main.once('ready-to-show', () => {
    readyMs = Date.now() - started
    if (!startHidden) main.show()
  })
  main.on('close', (event) => {
    if (quitting) return
    if (store.settings().closeToTray && tray) {
      event.preventDefault()
      main.hide()
    } else app.quit()
  })
  for (const name of ['hide', 'minimize'] as const) main.on(name as 'hide', () => send('visivel', false))
  for (const name of ['show', 'restore'] as const) main.on(name as 'show', () => send('visivel', true))
  main.on('focus', () => void reconnect())
  void main.loadURL(`${SCHEME}://app/index.html`)
  browser = new Browser(main, store, (tabs: BrowserTab[], active: string | null) => send('abas', { tabs, active }))
}

function createQuick() {
  quick = new BrowserWindow({
    width: 620, height: 380, show: false, frame: false, resizable: true, minWidth: 460, minHeight: 300, alwaysOnTop: true, skipTaskbar: true,
    title: 'Captura rápida', backgroundColor: '#12161b', icon: icon('icone.png'), webPreferences: preferences
  })
  secure(quick)
  quick.on('close', (event) => {
    if (quitting) return
    event.preventDefault()
    hideQuick()
  })
  void quick.loadURL(`${SCHEME}://app/index.html#captura`)
}

function toggleQuick() {
  if (!quick || quick.isDestroyed()) createQuick()
  if (quick!.isVisible()) return hideQuick()
  quickFromMain = main.isFocused()
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const [width] = quick!.getSize()
  quick!.setPosition(Math.round(workArea.x + (workArea.width - width) / 2), Math.round(workArea.y + workArea.height * 0.18))
  quick!.show()
  quick!.focus()
  quick!.webContents.focus()
  send('captura')
}

function hideQuick() {
  if (!quick?.isVisible()) return
  if (process.platform === 'win32' && !quickFromMain) quick.minimize()
  quick.hide()
  if (quickFromMain) main.focus()
}

function registerShortcut(accelerator: string) {
  globalShortcut.unregisterAll()
  shortcutError = null
  if (!accelerator) return
  try {
    if (!globalShortcut.register(accelerator, toggleQuick)) shortcutError = 'Este atalho já está em uso por outro programa.'
  } catch {
    shortcutError = 'Este atalho não é válido.'
  }
}

function createTray() {
  try {
    tray = new Tray(icon('bandeja.png'))
  } catch {
    return
  }
  tray.setToolTip('Ateliê CK')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Abrir o Ateliê CK', click: () => show() },
      { label: 'Captura rápida', click: toggleQuick },
      { type: 'separator' },
      { label: 'Sair', click: () => app.quit() }
    ])
  )
  tray.on('click', () => show())
}

function startIndexer(path: string) {
  indexer = new Worker(join(root, 'main', 'indexer.cjs'), { workerData: { path } })
  indexer.on('message', (status: IndexStatus) => {
    const finished = indexStatus.running && !status.running
    indexStatus = status
    send('indice', status)
    if (finished) changed()
  })
  indexer.on('error', (error: Error) => {
    indexStatus = { running: false, project: null, done: 0, queued: 0, error: error.message }
    send('indice', indexStatus)
    if (!quitting) setTimeout(() => startIndexer(path), 5000)
  })
  store.onScan = (scan) => {
    indexer.postMessage({ scan })
    watchFolders()
  }
}

function watchFolders() {
  const wanted = new Map(
    store.db.all("SELECT id, folder FROM projects WHERE folder IS NOT NULL AND mode <> 'referencias' AND archived = 0").map((row) => [row.id as string, row.folder as string])
  )
  for (const [id, entry] of watchers) {
    if (wanted.get(id) === entry.folder) continue
    entry.watcher.close()
    watchers.delete(id)
  }
  if (process.platform !== 'win32') return
  for (const [id, folder] of wanted) {
    if (watchers.has(id) || !isFolder(folder)) continue
    let timer: NodeJS.Timeout | undefined
    try {
      const watcher = watch(folder, { recursive: true }, (_event, name) => {
        if (name && String(name).split(/[\\/]/).some(isIgnoredDir)) return
        clearTimeout(timer)
        timer = setTimeout(() => indexer.postMessage({ scan: [id] }), 4000)
      })
      watcher.on('error', () => {
        watcher.close()
        watchers.delete(id)
      })
      watchers.set(id, { folder, watcher })
    } catch {
      watchers.delete(id)
    }
  }
}

let reconnecting = false
async function reconnect() {
  if (reconnecting) return
  reconnecting = true
  try {
    if ((await store.reconnectMoved()).length) changed()
  } catch {
    send('aviso', 'Não foi possível verificar pastas movidas.')
  } finally {
    reconnecting = false
  }
}

function checkReminders() {
  for (const task of store.dueReminders()) {
    const project = task.projectId ? store.getProject(task.projectId)?.name : null
    const notification = new Notification({ title: task.title, body: [project, task.due ? `Prazo ${task.due.split('-').reverse().join('/')}` : null].filter(Boolean).join(' · ') || 'Lembrete', icon: icon('icone.png') })
    notification.on('click', () => show({ to: 'tarefas', id: task.id }))
    notification.show()
  }
}

async function serve(request: Request) {
  const url = new URL(request.url)
  const path = decodeURIComponent(url.pathname)
  let file: string | null = null
  if (path.startsWith('/_anexo/')) file = store.attachmentPath(path.slice(8))
  else if (path.startsWith('/_arquivo/')) {
    const located = store.locate(path.slice(10)).path
    if (!['imagem', 'pdf'].includes(fileKind(located)) || isSecret(located)) return new Response(null, { status: 403 })
    file = located
  } else {
    const target = join(root, 'renderer', path)
    if (target.startsWith(join(root, 'renderer'))) file = target
  }
  if (!file || !existsSync(file)) return new Response(null, { status: 404 })
  const response = await net.fetch(pathToFileURL(file).toString())
  const headers = new Headers(response.headers)
  headers.set('X-Content-Type-Options', 'nosniff')
  if (extname(file) === '.html')
    headers.set(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' data: blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    )
  return new Response(response.body, { status: 200, headers })
}

function toBytes(data: unknown) {
  if (data instanceof Uint8Array) return data
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  throw new Error('Imagem inválida.')
}

const pickFile = async (filters: Electron.FileFilter[], title: string, folder?: string | null) => {
  const result = await dialog.showOpenDialog(main, { title, properties: ['openFile'], filters, defaultPath: folder ?? undefined })
  return result.canceled ? null : result.filePaths[0]
}

const mutate = <A extends any[], R>(fn: (...args: A) => R) => (...args: A): R => {
  const out = fn(...args)
  if (out instanceof Promise) void out.then(changed, () => {})
  else changed()
  return out
}

const api = {
  settings: () => store.settings(),
  saveSettings: (patch: Partial<Settings>) => {
    const next = store.saveSettings(patch)
    if (patch.shortcut !== undefined) registerShortcut(next.shortcut)
    if (patch.autoStart !== undefined && app.isPackaged) app.setLoginItemSettings({ openAtLogin: next.autoStart, args: ['--oculto'] })
    send('ajustes', next)
    return next
  },
  shortcutError: () => shortcutError,
  setOverlay: (color: string) => {
    if (process.platform !== 'darwin') main.setTitleBarOverlay?.({ color: '#00000000', symbolColor: color, height: 40 })
  },

  projects: (archived?: boolean) => store.projects(archived),
  project: (id: string) => store.getProject(id),
  createProject: mutate((input: { name: string; space: Project['space']; description?: string; parentId?: string | null }) => store.createProject(input)),
  updateProject: mutate((id: string, patch: Partial<Project>) => store.updateProject(id, patch)),
  deleteProject: mutate((id: string) => {
    store.deleteProject(id)
    browser.reset()
  }),
  pickFolder: async (title: string) => {
    const result = await dialog.showOpenDialog(main, { title, properties: ['openDirectory'] })
    return result.canceled ? null : result.filePaths[0]
  },
  scanRoot: async (path: string) => {
    const out = await store.scanRoot(path)
    const { roots } = store.settings()
    if (!roots.includes(path)) store.saveSettings({ roots: [...roots, path] })
    return out
  },
  importFolders: mutate((choices: ImportChoice[]) => store.importFolders(choices)),
  connectFolder: mutate((id: string, path: string) => store.connectFolder(id, path)),
  setProjectImage: async (id: string) => {
    const path = await pickFile([{ name: 'Imagens', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }], 'Escolher capa')
    const project = store.getProject(id)
    if (!path || !project) return project
    const image = store.attachFile(path, { type: 'projeto', id })
    if (project.cover.image) store.removeAttachment(project.cover.image)
    const out = store.updateProject(id, { cover: { ...project.cover, image: image.id } })
    changed()
    return out
  },
  setBackgroundImage: async () => {
    const path = await pickFile([{ name: 'Imagens', extensions: ['png', 'jpg', 'jpeg', 'webp'] }], 'Escolher fundo')
    if (!path) return store.settings()
    return api.saveSettings({ backgroundImage: store.attachFile(path, { type: 'projeto', id: 'fundo' }).id })
  },

  notes: (filter?: Parameters<Store['notes']>[0]) => store.notes(filter),
  note: (id: string) => store.getNote(id),
  journal: (projectId: string, day: string) => store.journal(projectId, day),
  saveNote: mutate((input: NoteInput) => store.saveNote(input)),
  deleteNote: mutate((id: string) => store.deleteNote(id)),
  links: (type: EntityType, id: string) => store.links(type, id),
  addLink: mutate((srcType: EntityType, src: string, dstType: EntityType, dst: string, relation?: string) => store.addLink(srcType, src, dstType, dst, relation)),
  removeLink: mutate((id: string) => store.removeLink(id)),
  entities: (text: string, projectId: string | null) => store.entities(text, projectId),
  pickFileRef: async (projectId: string | null) => {
    const path = await pickFile([], 'Vincular arquivo', projectId ? store.getProject(projectId)?.folder : null)
    return path ? store.addFileRef(projectId, path) : null
  },
  pickFolderRef: async (projectId: string | null) => {
    const path = await api.pickFolder('Vincular pasta')
    return path ? store.addFileRef(projectId, path) : null
  },
  fileRef: (projectId: string | null, path: string) => store.addFileRef(projectId, path),
  fileRefFromHandle: (handle: string) => store.fileRefFromHandle(handle),

  tasks: (projectId?: string | null) => store.tasks(projectId),
  task: (id: string) => store.getTask(id),
  saveTask: mutate((input: TaskInput) => store.saveTask(input)),
  moveTask: mutate((id: string, stage: string, beforeId: string | null) => store.moveTask(id, stage, beforeId)),
  deleteTask: mutate((id: string) => store.deleteTask(id)),
  suggestions: (minutes: number | null) => store.suggestions(minutes),

  addImage: mutate((data: unknown, mime: string, name: string, owner?: { type: 'nota' | 'tarefa'; id: string } | null) => store.addAttachment(toBytes(data), mime, name, owner)),
  attachment: (id: string) => store.getAttachment(id),
  tagAttachment: mutate((id: string, tags: string[]) => store.tagAttachment(id, tags)),
  removeAttachment: mutate((id: string) => store.removeAttachment(id)),

  search: (query: SearchQuery) => store.search(query),
  graph: (expanded: string[]) => store.graph(expanded),
  indexStatus: () => indexStatus,
  rescan: (id?: string) => store.onScan(id ? [id] : store.scannable()),

  projectFiles: (id: string, text?: string) => store.projectFiles(id, text),
  preview: (handle: string) => {
    const info = store.preview(handle)
    let text: string | null = null
    if (info.available && (info.kind === 'texto' || info.kind === 'html') && !isSecret(info.path) && statSync(info.path).size <= TEXT_LIMIT) text = readFileSync(info.path, 'utf8')
    return { ...info, text }
  },
  fileTags: (handle: string) => store.fileTags(handle),
  tagFile: mutate((handle: string, tags: string[]) => store.tagFile(handle, tags)),
  openFile: async (handle: string) => {
    const { path } = store.locate(handle)
    if (!existsSync(path)) throw new Error('O arquivo não está disponível neste caminho.')
    if (/\.(exe|com|bat|cmd|ps1|vbs|js|jse|wsf|msi|scr|lnk|reg|hta)$/i.test(path)) {
      const { response } = await dialog.showMessageBox(main, {
        type: 'warning', buttons: ['Cancelar', 'Abrir'], defaultId: 0, cancelId: 0, message: 'Este arquivo pode executar comandos no computador.', detail: path
      })
      if (response !== 1) return false
    }
    const error = await shell.openPath(path)
    if (error) throw new Error(`O Windows não abriu o arquivo: ${error}`)
    return true
  },
  revealFile: (handle: string) => {
    const { path } = store.locate(handle)
    if (!existsSync(path)) throw new Error('O arquivo não está disponível neste caminho.')
    shell.showItemInFolder(path)
  },
  openFolder: async (id: string) => {
    const folder = store.getProject(id)?.folder
    if (!isFolder(folder)) throw new Error('A pasta do projeto não está disponível.')
    await shell.openPath(folder)
  },
  openIde: async (id: string) => {
    const folder = store.getProject(id)?.folder
    if (!isFolder(folder)) throw new Error('A pasta do projeto não está disponível.')
    const { ide, idePath } = store.settings()
    if (ide === 'personalizada') {
      if (!existsSync(idePath)) throw new Error('Escolha o executável da IDE em Ajustes.')
      spawn(idePath, [folder], { detached: true, stdio: 'ignore' }).on('error', () => send('aviso', 'A IDE não pôde ser iniciada.')).unref()
      return
    }
    const path = folder.replaceAll('\\', '/').split('/').map(encodeURIComponent).join('/').replace(/^([A-Za-z])%3A/, '$1:')
    await shell.openExternal(`${ide}://file/${path.replace(/^\/+/, '')}/`)
  },
  pickIde: async () => {
    const path = await pickFile([{ name: 'Programas', extensions: process.platform === 'win32' ? ['exe'] : ['*'] }], 'Escolher IDE')
    return path ? api.saveSettings({ ide: 'personalizada', idePath: path }) : store.settings()
  },
  openExternal: async (url: string) => {
    if (/^https?:\/\//.test(url)) await shell.openExternal(url)
  },

  tabs: () => browser.list(),
  openTab: (url: string, projectId: string | null) => browser.openOrFocus(url, projectId),
  activateTab: (id: string) => browser.activate(id),
  navigateTab: (id: string, url: string) => browser.navigate(id, url),
  tabCommand: (id: string, action: Parameters<Browser['command']>[1]) => browser.command(id, action),
  assignTab: (id: string, projectId: string | null) => browser.assign(id, projectId),
  closeTab: (id: string) => browser.closeTab(id),
  placeBrowser: (bounds: Rectangle, visible: boolean) => browser.place(bounds, visible),
  pickHtml: async (projectId: string | null) => {
    const path = await pickFile([{ name: 'HTML', extensions: ['html', 'htm'] }], 'Abrir página local', projectId ? store.getProject(projectId)?.folder : null)
    return path ? browser.openOrFocus(browser.localUrl(path, projectId), projectId) : null
  },
  capture: async (tabId: string, owner: { type: 'nota' | 'tarefa'; id: string }) => {
    const shot = await browser.capture(tabId)
    const out = store.addAttachment(shot.png, 'image/png', `Captura · ${shot.title}`.slice(0, 120), owner, shot.url)
    changed()
    return out
  },

  gitLog: (id: string) => localHistory(store.getProject(id)?.folder ?? null),
  githubConnected: () => github.connected(),
  githubConnect: (token: string) => github.connect(token),
  githubDisconnect: () => github.disconnect(),
  githubRepos: (user: string) => github.repos(user),
  githubImport: mutate((repos: { name: string; description: string }[]) => github.importRepos(repos)),
  githubItems: (id: string) => github.items(id),
  githubSync: mutate((id: string) => github.sync(id)),
  setRepo: mutate((id: string, repo: string | null) => store.setRepo(id, repo)),

  exportCalendar: async (projectId: string | null) => {
    const tasks = store.tasks(projectId).flatMap((task) => [task, ...task.subtasks]).filter((task) => task.due)
    if (!tasks.length) throw new Error('Nenhuma tarefa com prazo para exportar.')
    const result = await dialog.showSaveDialog(main, { title: 'Exportar entregas', defaultPath: `atelie-ck-${localDay()}.ics`, filters: [{ name: 'Calendário', extensions: ['ics'] }] })
    if (result.canceled || !result.filePath) return null
    writeFileSync(result.filePath, toCalendar(tasks, store.projects()))
    return { path: result.filePath, count: tasks.length }
  },
  exportBackup: async () => {
    const result = await dialog.showSaveDialog(main, { title: 'Exportar backup', defaultPath: `atelie-ck-${localDay()}.zip`, filters: [{ name: 'Backup do Ateliê CK', extensions: ['zip'] }] })
    if (result.canceled || !result.filePath) return null
    writeFileSync(result.filePath, await createBackup(store))
    return result.filePath
  },
  importBackup: async () => {
    const path = await pickFile([{ name: 'Backup do Ateliê CK', extensions: ['zip'] }], 'Restaurar backup')
    if (!path) return null
    const out = await restoreBackup(store, readFileSync(path))
    browser.reset()
    registerShortcut(store.settings().shortcut)
    send('ajustes', store.settings())
    changed()
    return out
  },

  loadDemo: mutate(() => loadDemo(store)),
  removeDemo: mutate(() => {
    removeDemo(store)
    browser.reset()
  }),
  quickCapture: () => toggleQuick(),
  hideQuick: () => hideQuick(),
  openRoute: (to: string, id?: string) => show({ to, id }),
  diagnostics: () => {
    const metrics = app.getAppMetrics()
    return {
      openMs: readyMs, version: app.getVersion(), data: store.dir, processes: metrics.length,
      memoryMb: Math.round(metrics.reduce((sum, item) => sum + (item.memory.privateBytes ?? item.memory.workingSetSize), 0) / 1024),
      cpu: Math.round(metrics.reduce((sum, item) => sum + item.cpu.percentCPUUsage, 0) * 10) / 10,
      documents: store.db.get('SELECT count(*) AS n FROM docs')!.n as number
    }
  }
}

export type Api = typeof api

app.on('session-created', (created) => process.platform !== 'win32' && created.setSpellCheckerLanguages([]))
app.on('second-instance', () => main && show())
app.on('before-quit', () => (quitting = true))
app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  for (const { watcher } of watchers.values()) watcher.close()
  void indexer?.terminate()
  store?.db.close()
})
app.on('window-all-closed', () => app.quit())

void app.whenReady().then(() => {
  const dir = app.getPath('userData')
  mkdirSync(dir, { recursive: true })
  const path = join(dir, 'atelie.db')
  try {
    const db = new Database(path)
    db.migrate()
    store = new Store(db, dir)
  } catch (error) {
    dialog.showErrorBox('Ateliê CK', `Os dados não puderam ser abertos.\n\n${error instanceof Error ? error.message : error}\n\n${path}`)
    app.exit(1)
    return
  }
  github = new Github(store, dir)
  Menu.setApplicationMenu(null)
  session.defaultSession.protocol.handle(SCHEME, async (request) => {
    try {
      return await serve(request)
    } catch {
      return new Response(null, { status: 404 })
    }
  })
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  ipcMain.handle('ck', async (event, method: string, args: unknown[]) => {
    if (!event.senderFrame?.url.startsWith(`${SCHEME}://app/`)) throw new Error('Origem recusada.')
    if (!Object.hasOwn(api, method)) throw new Error('Operação desconhecida.')
    try {
      return { ok: true, value: await (api as any)[method](...args) }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })
  startIndexer(path)
  createMain()
  createTray()
  registerShortcut(store.settings().shortcut)
  main.webContents.once('did-finish-load', () => {
    createQuick()
    store.onScan(store.scannable())
    void reconnect()
    checkReminders()
  })
  setInterval(checkReminders, 20000)
  setInterval(() => store.onScan(store.scannable()), 15 * 60 * 1000)
})
