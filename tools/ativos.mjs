import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import electron from 'electron'

const root = join(import.meta.dirname, '..')
const work = join(tmpdir(), 'atelie-ativos')
mkdirSync(work, { recursive: true })
await build({ entryPoints: [join(root, 'tools/personagem/pagina.ts')], bundle: true, format: 'iife', outfile: join(work, 'pagina.js') })
writeFileSync(join(work, 'pagina.html'), '<!doctype html><meta charset="utf-8"><script src="pagina.js"></script>')
writeFileSync(
  join(work, 'gerar.cjs'),
  `const { app, BrowserWindow } = require('electron')
const { writeFileSync, mkdirSync } = require('node:fs')
const { join } = require('node:path')
const [root, work] = process.argv.slice(-2)
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, webPreferences: { offscreen: true } })
  window.webContents.on('console-message', (event) => event.level === 'error' && console.error(event.message))
  await window.loadFile(join(work, 'pagina.html'))
  const out = await window.webContents.executeJavaScript('run()')
  const folder = join(root, 'assets', 'personagem')
  mkdirSync(join(folder, 'vistas'), { recursive: true })
  writeFileSync(join(folder, 'warlocks.glb'), Buffer.from(out.glb, 'base64'))
  for (const [name, data] of Object.entries(out.images)) writeFileSync(join(folder, 'vistas', name + '.png'), Buffer.from(data, 'base64'))
  console.log(JSON.stringify(out.info))
  app.exit(0)
}).catch((error) => { console.error(error); app.exit(1) })`
)
const linux = process.platform === 'linux' ? ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'] : []
const result = spawnSync(electron, [...linux, join(work, 'gerar.cjs'), root, work], { stdio: 'inherit' })
process.exit(result.status ?? 1)
