import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import electron from 'electron'
import { _electron } from 'playwright'

export const root = join(import.meta.dirname, '..')
export const temporary = (name) => mkdtempSync(join(tmpdir(), `atelie-${name}-`))

export async function start(data, { env = {}, args = [], executable } = {}) {
  const linux = process.platform === 'linux' ? ['--no-sandbox', '--enable-unsafe-swiftshader', '--password-store=basic'] : []
  const app = await _electron.launch({ executablePath: executable ?? electron, args: [...linux, ...(executable ? [] : [root]), ...args], env: { ...process.env, ATELIE_DADOS: data, ...env } })
  let page
  for (let i = 0; i < 200 && !page; i++) {
    page = app.windows().find((window) => window.url() === 'ck://app/index.html')
    if (!page) await new Promise((resolve) => setTimeout(resolve, 100))
  }
  if (process.platform === 'linux') await resize(app, 900, 600)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (entry) => entry.type() === 'error' && errors.push(entry.text()))
  await page.waitForSelector('.trilho')
  const call = (method, ...params) =>
    page.evaluate(async ([name, list]) => {
      const out = await window.ck.call(name, list)
      if (!out.ok) throw new Error(out.error)
      return out.value
    }, [method, params])
  return { app, page, call, errors }
}

export const windowOf = (app, action, ...values) =>
  app.evaluate(({ BrowserWindow }, [name, args]) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL() === 'ck://app/index.html')[name](...args), [action, values])

const resize = (app, width, height) => windowOf(app, 'setSize', width, height)

export async function until(check, label, timeout = 15000) {
  const end = Date.now() + timeout
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > end) throw new Error(`Tempo esgotado: ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

export const settled = (page) =>
  until(() => page.evaluate(() => {
    const state = window.atelie?.scene?.inspect()
    return state && !state.travelling && !state.settling
  }), 'cena parada', 30000)

export const light = (call, extra = {}) => call('saveSettings', { quality: 'baixa', effects: 'minimos', ...extra })

export const choose = (app, path) =>
  app.evaluate(({ dialog }, target) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target] })
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target })
  }, path)

export const watchOpen = (app) =>
  app.evaluate(({ shell }) => {
    globalThis.abertos = []
    shell.openPath = async (path) => (globalThis.abertos.push(path), '')
  })

export const opened = (app) => app.evaluate(() => globalThis.abertos)

export const place = (page) => page.evaluate(() => {
  const { to, id } = window.atelie.nav.current()
  return { to, id }
})

export const indexed = (call) => until(async () => {
  const status = await call('indexStatus')
  return !status.running && !status.queued
}, 'indexação')

export async function quit(app) {
  await app.evaluate(({ app: electronApp }) => setImmediate(() => electronApp.quit())).catch(() => {})
  await app.close().catch(() => {})
}

export async function serve(html) {
  const { createServer } = await import('node:http')
  const server = createServer((_request, response) => {
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    response.end(html)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { port: server.address().port, close: () => new Promise((resolve) => (server.closeAllConnections(), server.close(resolve))) }
}
