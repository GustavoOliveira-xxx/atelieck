import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { indexed, light, place, quit, settled, start, temporary, until, windowOf } from './apoio.mjs'

let session
let page
let call
const inspect = () => page.evaluate(() => window.atelie.scene.inspect())
const near = (a, b, limit = 0.05) => Math.hypot(...a.map((value, i) => value - b[i])) < limit
const rail = (name) => page.locator('.trilho').getByRole('button', { name, exact: true })

before(async () => {
  session = await start(temporary('navegacao'))
  ;({ page, call } = session)
  await light(call, { motion: 'completo', characterMotion: 'discreta' })
  await call('loadDemo')
  await indexed(call)
  await page.locator('.cartao-projeto').first().waitFor()
  await settled(page)
})
after(() => quit(session.app))

test('três destinos em sequência rápida terminam no último', async () => {
  const trail = await page.evaluate(async () => {
    const { nav, scene } = window.atelie
    const seen = []
    for (const to of ['notas', 'tarefas', 'mapa']) {
      nav.go(to)
      await new Promise((resolve) => setTimeout(resolve, 60))
      seen.push([scene.inspect().place.to, scene.inspect().travelling])
    }
    return seen
  })
  assert.deepEqual(trail.map(([to]) => to), ['notas', 'tarefas', 'mapa'])
  assert.ok(trail.some(([, travelling]) => travelling))
  await settled(page)
  const state = await inspect()
  assert.ok(near(state.target, state.goal))
  assert.equal((await place(page)).to, 'mapa')
  assert.equal(await page.locator('h1').innerText(), 'Mapa')
})

test('Voltar durante a transição devolve destino, rolagem e foco', async () => {
  for (let i = 0; i < 30; i++) await call('saveNote', { type: 'nota', title: `Nota ${i}`, doc: {}, text: 'texto', projectId: null })
  await rail('Notas').click()
  await page.getByRole('button', { name: /^Nota Nota 3 / }).waitFor()
  const item = page.getByRole('button', { name: /^Nota Nota 3 / })
  await item.scrollIntoViewIfNeeded()
  await item.focus()
  const before = await page.evaluate(() => document.querySelector('[data-rolagem]').scrollTop)
  assert.ok(before > 100)
  await page.keyboard.press('Enter')
  await page.getByLabel('Título da nota').waitFor()
  await page.evaluate(() => (window.atelie.nav.go('busca'), window.atelie.nav.back()))
  await page.evaluate(() => window.atelie.nav.back())
  await until(() => page.evaluate((top) => Math.abs((document.querySelector('[data-rolagem]')?.scrollTop ?? 0) - top) < 3, before), 'rolagem restaurada')
  await until(() => page.evaluate(() => document.activeElement?.textContent.includes('Nota 3')), 'foco restaurado')
  assert.equal((await place(page)).to, 'notas')
  await settled(page)
  const state = await inspect()
  assert.ok(near(state.target, state.goal))
})

test('o teclado percorre os destinos e move tarefas no quadro', async () => {
  await rail('Painel').focus()
  await page.keyboard.press('Tab')
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Projetos')
  await page.keyboard.press('Enter')
  assert.equal((await place(page)).to, 'projetos')
  await page.keyboard.press('Control+4')
  const card = page.getByRole('button', { name: /^Desenhar a escolha de temas/ })
  await card.focus()
  await page.keyboard.press('Alt+ArrowRight')
  await until(async () => (await call('tasks')).find((task) => task.title === 'Desenhar a escolha de temas').cat === 'meio', 'tarefa em andamento')
  await until(() => page.evaluate(() => document.activeElement?.closest('.coluna.meio') && document.activeElement.textContent.includes('Desenhar a escolha')), 'foco na tarefa movida')
  await page.keyboard.press('Alt+ArrowRight')
  await until(async () => (await call('tasks')).find((task) => task.title === 'Desenhar a escolha de temas').cat === 'fim', 'tarefa concluída')
  assert.equal((await place(page)).to, 'tarefas')
})

test('redimensionar mantém o enquadramento e o conteúdo visível', async () => {
  await rail('Projetos').click()
  for (const [width, height] of [[1200, 760], [900, 600]]) {
    await windowOf(session.app, 'setSize', width, height)
    await until(() => page.evaluate((w) => Math.abs(innerWidth - w) < 20, width), 'janela redimensionada')
    await settled(page)
    const state = await inspect()
    assert.ok(near(state.position, state.wanted, 0.2))
    const box = await page.locator('.painel').boundingBox()
    assert.ok(box.x >= 88 && box.x + box.width <= width && box.y + box.height <= height)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  }
})

test('na bandeja o cenário para de desenhar e volta ao reabrir', async () => {
  const main = (action) => windowOf(session.app, action)
  for (let i = 0; i < 2; i++) {
    await main('close')
    await until(async () => !(await inspect()).rendering, 'cenário parado')
    assert.equal(await main('isVisible'), false)
    const { frames } = await inspect()
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 900)))
    assert.equal((await inspect()).frames, frames)
    await main('show')
    await until(async () => (await inspect()).frames > frames, 'cenário retomado')
  }
})

test('movimento reduzido enquadra sem percurso', async () => {
  await call('saveSettings', { motion: 'reduzido' })
  await until(() => page.evaluate(() => document.documentElement.dataset.movimento === 'reduzido'), 'movimento reduzido')
  const trail = await page.evaluate(async () => {
    const { nav, scene } = window.atelie
    const out = []
    for (const to of ['notas', 'mapa', 'busca', 'painel']) {
      nav.go(to)
      await new Promise((resolve) => setTimeout(resolve, 150))
      out.push(scene.inspect().travelling)
    }
    return out
  })
  assert.deepEqual(trail, [false, false, false, false])
  assert.deepEqual(session.errors, [])
})
