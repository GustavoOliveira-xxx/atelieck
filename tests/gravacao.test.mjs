import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { indexed, light, quit, settled, start, temporary, until } from './apoio.mjs'

const data = temporary('gravacao')
let session
let page
let call
const rail = (name) => page.locator('.trilho').getByRole('button', { name, exact: true })
const sql = (text) => {
  const db = new DatabaseSync(join(data, 'atelie.db'))
  db.exec('PRAGMA busy_timeout = 5000')
  db.exec(text)
  db.close()
}

before(async () => {
  session = await start(data)
  ;({ page, call } = session)
  await light(call, { motion: 'completo', characterMotion: 'discreta' })
  await call('loadDemo')
  await indexed(call)
  await page.locator('.cartao-projeto').first().waitFor()
  await settled(page)
  for (let i = 0; i < 3; i++) await call('saveNote', { type: 'nota', title: `Nota ${i}`, doc: {}, text: 'texto', projectId: null })
})
after(() => quit(session.app))

test('salva durante a animação', async () => {
  const id = await page.evaluate(() => {
    const id = crypto.randomUUID()
    window.atelie.nav.go('nota', id, { fresh: true })
    return id
  })
  await page.getByLabel('Título da nota').fill('Escrita em movimento')
  await page.evaluate(() => window.atelie.nav.go('projetos'))
  await until(async () => (await call('note', id))?.title === 'Escrita em movimento', 'nota salva ao sair')
})

test('falha ao salvar mantém o texto e oferece nova tentativa', async () => {
  const note = (await call('notes', { types: ['nota'] })).find((item) => item.title === 'Nota 1')
  await page.evaluate((id) => window.atelie.nav.go('nota', id), note.id)
  await page.getByLabel('Título da nota').waitFor()
  sql("CREATE TRIGGER falha BEFORE UPDATE ON notes BEGIN SELECT RAISE(ABORT, 'disco indisponível'); END")
  try {
    await page.getByLabel('Título da nota').fill('Título que não pode sumir')
    await page.getByText('Não salvou: disco indisponível').waitFor()
    assert.equal(await page.getByLabel('Título da nota').inputValue(), 'Título que não pode sumir')
  } finally {
    sql('DROP TRIGGER falha')
  }
  await page.getByRole('button', { name: 'Tentar novamente' }).click()
  await until(async () => (await call('note', note.id)).title === 'Título que não pode sumir', 'nova tentativa salva')
  await page.locator('.gravacao.salvo').waitFor()
})

test('falha ao salvar depois de sair da nota avisa e permite repetir', async () => {
  const note = (await call('notes', { types: ['nota'] })).find((item) => item.title === 'Nota 2')
  await page.evaluate((id) => window.atelie.nav.go('nota', id), note.id)
  await page.getByLabel('Título da nota').waitFor()
  sql("CREATE TRIGGER falha BEFORE UPDATE ON notes BEGIN SELECT RAISE(ABORT, 'disco indisponível'); END")
  try {
    await page.getByLabel('Título da nota').fill('Saída sem perda')
    await page.evaluate(() => window.atelie.nav.go('projetos'))
    await page.getByRole('alert').filter({ hasText: 'disco indisponível' }).waitFor()
  } finally {
    sql('DROP TRIGGER falha')
  }
  await page.getByRole('alert').getByRole('button', { name: 'Tentar novamente' }).click()
  await until(async () => (await call('note', note.id)).title === 'Saída sem perda', 'nota salva na segunda tentativa')
})

test('uma conclusão que falha não é celebrada', async () => {
  const task = (await call('tasks')).find((item) => item.title === 'Calibrar o segundo sensor')
  await page.evaluate(() => {
    window.celebrou = 0
    const { scene } = window.atelie
    const run = scene.completeTask.bind(scene)
    scene.completeTask = () => (window.celebrou++, run())
  })
  await rail('Tarefas').click()
  sql("CREATE TRIGGER falha BEFORE UPDATE ON tasks BEGIN SELECT RAISE(ABORT, 'disco indisponível'); END")
  try {
    await page.getByRole('button', { name: `Concluir ${task.title}` }).click()
    await page.getByRole('alert').filter({ hasText: 'disco indisponível' }).waitFor()
    assert.equal(await page.evaluate(() => window.celebrou), 0)
  } finally {
    sql('DROP TRIGGER falha')
  }
  await page.getByRole('alert').getByRole('button', { name: 'Tentar novamente' }).click()
  await until(() => page.evaluate(() => window.celebrou === 1), 'celebração após gravar')
  assert.equal((await call('task', task.id)).cat, 'fim')
})

test('nenhum erro ficou no console', () => assert.deepEqual(session.errors, []))
