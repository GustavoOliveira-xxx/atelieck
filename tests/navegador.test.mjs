import assert from 'node:assert/strict'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { choose, indexed, light, quit, serve, start, temporary, until } from './apoio.mjs'

const data = temporary('navegador')
let session
let page
let call
let project
let server
const inTab = (part, script) =>
  session.app.evaluate(({ webContents }, [address, code]) => webContents.getAllWebContents().find((item) => item.getURL().includes(address))?.executeJavaScript(code, true), [part, script])
const loaded = (title) => until(async () => (await call('tabs')).tabs.find((tab) => tab.title === title && !tab.loading), `aba ${title}`)

before(async () => {
  server = await serve('<title>Servidor local</title><body style="background:#a33"><h1>Servidor</h1></body>')
  session = await start(data)
  ;({ page, call } = session)
  await light(call, { motion: 'reduzido' })
  await call('loadDemo')
  await indexed(call)
  project = (await call('projects')).find((item) => item.name === 'ConneCK')
})
after(async () => {
  await quit(session.app)
  await server.close()
})

test('abre servidor local e HTML da pasta com recursos e links', async () => {
  await page.evaluate(() => window.atelie.nav.go('navegador'))
  await call('openTab', `localhost:${server.port}`, project.id)
  await loaded('Servidor local')
  await choose(session.app, join(data, 'exemplos', 'ConneCK', 'site', 'index.html'))
  await call('pickHtml', project.id)
  await loaded('ConneCK')
  assert.equal(await inTab('ck-local', 'getComputedStyle(document.body).backgroundColor'), 'rgb(16, 32, 42)')
  assert.ok(await inTab('ck-local', 'document.images[0].naturalWidth > 0'))
  await inTab('ck-local', 'document.querySelector("a").click()')
  const tab = await loaded('Temas')
  assert.equal(tab.canBack, true)
})

test('páginas não alcançam as funções do hub nem outros arquivos', async () => {
  for (const address of ['ck-local', `localhost:${server.port}`]) {
    assert.equal(await inTab(address, 'typeof window.ck'), 'undefined')
    assert.equal(await inTab(address, 'typeof require'), 'undefined')
    assert.equal(await inTab(address, 'fetch("ck://app/index.html").then(() => "abriu", () => "bloqueado")'), 'bloqueado')
  }
  assert.equal(await inTab(`localhost:${server.port}`, `fetch("ck-local://${project.id}/site/index.html").then(() => "abriu", () => "bloqueado")`), 'bloqueado')
  assert.notEqual(await inTab('ck-local', 'fetch("/%2e%2e/%2e%2e/%2e%2e/atelie.db").then((r) => r.status, () => 0)'), 200)
})

test('captura guarda só o conteúdo da página', async () => {
  const task = await call('saveTask', { projectId: project.id, title: 'Conferir servidor' })
  const { tabs } = await call('tabs')
  const tab = tabs.find((item) => item.title === 'Servidor local')
  await call('activateTab', tab.id)
  await until(() => page.evaluate(() => document.querySelector('.aba.ativa')?.textContent.includes('Servidor local')), 'aba ativa')
  await new Promise((resolve) => setTimeout(resolve, 500))
  const image = await call('capture', tab.id, { type: 'tarefa', id: task.id })
  const color = await page.evaluate(async (id) => {
    const bitmap = await createImageBitmap(await (await fetch(`/_anexo/${id}`)).blob())
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')
    context.drawImage(bitmap, 0, 0)
    return [...context.getImageData(bitmap.width - 4, bitmap.height - 4, 1, 1).data.slice(0, 3)]
  }, image.id)
  assert.deepEqual(color, [170, 51, 51])
  assert.match(image.sourceUrl, /^http:\/\/localhost/)
})

test('servidor desligado mostra o motivo e preserva o endereço', async () => {
  const other = await serve('<title>Breve</title>')
  const address = `localhost:${other.port}`
  await other.close()
  await call('openTab', address, project.id)
  await page.getByText('O servidor não respondeu. Inicie-o e recarregue.').waitFor()
  assert.match((await call('project', project.id)).lastUrl, new RegExp(address))
})

test('recusa protocolos fora do navegador e chamadas inexistentes', async () => {
  await assert.rejects(call('openTab', 'file:///etc/passwd', null), /aceita/)
  await assert.rejects(call('constructor'), /desconhecida/)
})

test('captura rápida mantém o rascunho até salvar', async () => {
  await page.getByRole('button', { name: 'Capturar ideia' }).click()
  const quick = session.app.windows().find((window) => window.url().endsWith('#captura'))
  await quick.locator('.texto').click()
  await quick.keyboard.type('Rascunho em aberto')
  await quick.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Capturar ideia' }).click()
  assert.match(await quick.locator('.texto').innerText(), /Rascunho em aberto/)
  await quick.getByRole('button', { name: /^Salvar/ }).click()
  await until(async () => (await call('notes', { inbox: true })).some((note) => note.text === 'Rascunho em aberto'), 'captura salva')
  assert.deepEqual(session.errors, [])
})
