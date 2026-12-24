import { mkdirSync, writeFileSync } from 'node:fs'
import { cpus, totalmem, type } from 'node:os'
import { join } from 'node:path'
import { indexed, place, quit, settled, start, temporary, until, windowOf } from './apoio.mjs'

const executable = process.argv[2]
const data = temporary('medida')
const root = temporary('acervo')
const words = 'bússola relógio ponte janela vento cobre linha mapa eixo prisma farol trilho lente cabo pino placa'.split(' ')
for (let p = 0; p < 40; p++) {
  const folder = join(root, `Projeto ${String(p).padStart(2, '0')}`)
  mkdirSync(join(folder, 'docs'), { recursive: true })
  writeFileSync(join(folder, 'package.json'), '{}')
  for (let f = 0; f < 50; f++) writeFileSync(join(folder, 'docs', `texto-${f}.md`), Array.from({ length: 160 }, (_, i) => words[(i * 7 + f * 3 + p) % words.length]).join(' ') + (p === 21 && f === 9 ? ' ornitorrinco' : ''))
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const out = { maquina: `${type()}, ${cpus()[0].model}, ${cpus().length} núcleos, ${Math.round(totalmem() / 2 ** 30)} GB` }

let session = await start(data, { executable })
await quit(session.app)
const begin = Date.now()
session = await start(data, { executable })
out.aberturaAteInterfaceMs = Date.now() - begin
const { app, page, call } = session
out.aberturaInternaMs = (await call('diagnostics')).openMs
out.placaDeVideo = await page.evaluate(() => {
  const gl = document.createElement('canvas').getContext('webgl2')
  return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
})

const found = await call('scanRoot', root)
const indexing = Date.now()
await call('importFolders', found.map(({ path, name }) => ({ path, name, space: 'pessoal', mode: 'completo', projectId: null })))
await page.evaluate(() => window.atelie.nav.go('notas'))
out.navegaDuranteIndexacao = (await place(page)).to === 'notas' && (await call('indexStatus')).running
await indexed(call)
out.indexarSegundos = Math.round((Date.now() - indexing) / 100) / 10
out.itensNoIndice = (await call('diagnostics')).documents

const time = (text) => page.evaluate(async (query) => {
  const list = []
  for (let i = 0; i < 15; i++) {
    const from = performance.now()
    await window.ck.call('search', [{ text: query }])
    list.push(performance.now() - from)
  }
  return Math.round(list.sort((a, b) => a - b)[7] * 10) / 10
}, text)
out.buscaRaraMs = await time('ornitorrinco')
out.buscaComumMs = await time('bússola')

await page.evaluate(() => window.atelie.nav.go('painel'))
await settled(page)
await page.evaluate(() => ['projetos', 'notas', 'mapa'].forEach((to, i) => setTimeout(() => window.atelie.nav.go(to), i * 1200)))
await wait(4000)
await until(() => page.evaluate(() => window.atelie.scene.inspect().fps > 0), 'medição de fluidez')
const scene = await page.evaluate(() => window.atelie.scene.inspect())
Object.assign(out, { quadrosPorSegundoEmTransicao: scene.fps, triangulos: scene.triangles, chamadasDeDesenho: scene.calls, resolucaoDoCenario: scene.ratio })
await page.evaluate(() => window.atelie.nav.go('painel'))
await wait(4000)
const usage = async () => {
  const { memoryMb, cpu } = await call('diagnostics')
  return { memoriaMb: memoryMb, processadorPorCento: cpu }
}
await call('diagnostics')
await wait(3000)
out.cenarioAtivo = await usage()
await windowOf(app, 'close')
await wait(2000)
await call('diagnostics')
await wait(4000)
out.naBandeja = await usage()
console.log(JSON.stringify(out, null, 2))
await quit(app)
