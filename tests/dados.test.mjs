import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { choose, indexed, light, quit, start, temporary, until } from './apoio.mjs'

const root = temporary('projetos')
const make = (name, files) => {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, name, path, '..'), { recursive: true })
    writeFileSync(join(root, name, path), content)
  }
}
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Teste', '-c', 'user.email=teste@exemplo.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd })
let session
let call
const choice = (path, extra = {}) => ({ path: join(root, path), name: path, space: 'pessoal', mode: 'completo', projectId: null, ...extra })
const find = async (text) => (await call('search', { text })).map((hit) => hit.title)
const named = async (name) => (await call('projects')).find((project) => project.name === name)

before(async () => {
  make('Farol', { 'package.json': '{}', 'guia.md': 'O pergaminho azul fica aqui.', 'contratos/acordo.md': 'Cláusula zibeline.', '.env': 'CHAVE=segredoabsoluto', 'chaves/id_rsa': 'segredoabsoluto', 'token.txt': 'segredoabsoluto', 'senhas do banco.txt': 'segredoabsoluto', 'tokenizador.md': 'análise léxica', 'node_modules/a/index.js': 'pacoteignorado' })
  make('Rota', { 'README.md': 'Conteúdo quermesse', 'dados.csv': 'a,b' })
  make('Cofre', { 'README.md': 'Conteúdo sigiloquartzo' })
  git(join(root, 'Farol'), 'init', '-q')
  git(join(root, 'Farol'), 'add', 'guia.md')
  git(join(root, 'Farol'), 'commit', '-qm', 'Primeiro registro')
  session = await start(temporary('dados'))
  call = session.call
  await light(call, { motion: 'reduzido' })
})
after(() => quit(session.app))

test('importa em lote sem duplicar ao repetir', async () => {
  const found = await call('scanRoot', root)
  assert.deepEqual(found.map((item) => [item.name, item.status]).sort(), [['Cofre', 'novo'], ['Farol', 'novo'], ['Rota', 'novo']])
  const choices = [choice('Farol'), choice('Rota', { mode: 'nomes' }), choice('Cofre', { mode: 'referencias' })]
  await call('importFolders', choices)
  await call('importFolders', choices)
  assert.equal((await call('projects')).length, 3)
  assert.ok((await call('scanRoot', root)).every((item) => item.status === 'cadastrado'))
  await indexed(call)
  assert.equal((await call('gitLog', (await named('Farol')).id)).commits[0].subject, 'Primeiro registro')
})

test('respeita os modos de indexação e nunca lê credenciais', async () => {
  assert.deepEqual(await find('pergaminho'), ['guia.md'])
  assert.deepEqual(await find('quermesse'), [])
  assert.deepEqual(await find('dados.csv'), ['dados.csv'])
  assert.deepEqual(await find('sigiloquartzo'), [])
  assert.deepEqual(await find('segredoabsoluto'), [])
  assert.deepEqual(await find('id_rsa'), [])
  assert.deepEqual(await find('lexica'), ['tokenizador.md'])
  assert.deepEqual(await find('pacoteignorado'), [])
  const farol = await named('Farol')
  await assert.rejects(call('fileRef', farol.id, join(root, 'Farol', '.env')), /credenciais/)
})

test('excluir um local apaga o texto já extraído', async () => {
  assert.deepEqual(await find('zibeline'), ['acordo.md'])
  const farol = await named('Farol')
  await call('updateProject', farol.id, { excluded: ['contratos'] })
  assert.deepEqual(await find('zibeline'), [])
  await indexed(call)
  assert.deepEqual(await find('zibeline'), [])
  await call('updateProject', farol.id, { mode: 'nomes' })
  assert.deepEqual(await find('pergaminho'), [])
  await call('updateProject', farol.id, { mode: 'completo' })
  await indexed(call)
  assert.deepEqual(await find('pergaminho'), ['guia.md'])
})

test('reconecta a pasta movida e mantém vínculos', async () => {
  const farol = await named('Farol')
  const note = await call('saveNote', { type: 'decisao', title: 'Guia oficial', doc: {}, text: 'Seguir o guia', projectId: farol.id })
  await call('addLink', 'nota', note.id, 'arquivo', await call('fileRef', farol.id, join(root, 'Farol', 'guia.md')), 'registrada em')
  renameSync(join(root, 'Farol'), join(root, 'Farol Novo'))
  const moved = (await call('scanRoot', root)).find((item) => item.name === 'Farol Novo')
  assert.deepEqual([moved.status, moved.matches[0].id], ['reconectar', farol.id])
  await call('importFolders', [choice('Farol Novo', { projectId: farol.id })])
  assert.equal((await call('project', farol.id)).folder, join(root, 'Farol Novo'))
  const [link] = (await call('note', note.id)).links
  assert.equal(link.available, true)
  assert.equal((await call('projects')).length, 3)
})

test('uma cópia da pasta não toma o lugar da original', async () => {
  cpSync(join(root, 'Rota'), join(root, 'Rota copia'), { recursive: true })
  const copy = (await call('scanRoot', root)).find((item) => item.name === 'Rota copia')
  assert.equal(copy.status, 'novo')
})

test('PDF, commit do texto e acentos aparecem na mesma busca', async () => {
  await call('loadDemo')
  await indexed(call)
  assert.deepEqual(await find('caleidoscopio'), ['pesquisa.pdf'])
  const [hit] = await call('search', { text: 'questionario' })
  assert.equal(hit.kind, 'decisao')
})

test('registra o dia em três projetos sem misturar os textos', async () => {
  const projects = (await call('projects')).slice(0, 3)
  const day = new Date().toLocaleDateString('sv')
  for (const project of projects) await call('saveNote', { type: 'diario', title: project.name, doc: {}, text: `Avanço em ${project.name}`, projectId: project.id, day })
  for (const project of projects) assert.equal((await call('journal', project.id, day)).text, `Avanço em ${project.name}`)
})

test('tarefas aceitam etapas próprias, subtarefas e exportação .ics', async () => {
  const rota = await named('Rota')
  await call('updateProject', rota.id, { stages: [{ id: 'fila', name: 'Fila', cat: 'inicio' }, { id: 'revisao', name: 'Revisão', cat: 'meio' }, { id: 'pronto', name: 'Pronto', cat: 'fim' }] })
  const task = await call('saveTask', { projectId: rota.id, title: 'Enviar relatório; versão, final', due: '2030-02-28', detail: 'Linha 1\nLinha 2' })
  await call('saveTask', { parentId: task.id, title: 'Revisar anexos', due: '2030-02-27' })
  assert.equal((await call('moveTask', task.id, 'revisao', null)).stage, 'revisao')
  const path = join(temporary('ics'), 'entregas.ics')
  await choose(session.app, path)
  assert.equal((await call('exportCalendar', rota.id)).count, 2)
  const text = readFileSync(path, 'utf8')
  assert.match(text, /BEGIN:VCALENDAR\r\n/)
  assert.match(text, /DTSTART;VALUE=DATE:20300228\r\nDTEND;VALUE=DATE:20300301/)
  assert.match(text, /SUMMARY:Rota: Enviar relatório\\; versão\\, final/)
  assert.ok(text.split('\r\n').every((line) => Buffer.byteLength(line) <= 75))
})

test('remover exemplos preserva os projetos reais', async () => {
  await call('removeDemo')
  assert.deepEqual((await call('projects')).map((project) => project.name).sort(), ['Cofre', 'Farol', 'Rota'])
  assert.deepEqual(await find('caleidoscopio'), [])
})

test('backup restaura em outra instalação e permite reconectar', async () => {
  const farol = await named('Farol')
  const image = await call('saveNote', { type: 'nota', title: 'Com imagem', doc: {}, text: 'imagem', projectId: farol.id })
  await session.page.evaluate(async (id) => {
    const canvas = new OffscreenCanvas(8, 8)
    canvas.getContext('2d').fillRect(0, 0, 8, 8)
    const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())
    await window.ck.call('addImage', [bytes, 'image/png', 'quadro.png', { type: 'nota', id }])
  }, image.id)
  await call('saveSettings', { gold: '#aa8800' })
  const file = join(temporary('copia'), 'backup.zip')
  await choose(session.app, file)
  await call('exportBackup')
  const target = temporary('outro')
  const other = await start(target)
  try {
    const gone = temporary('destino')
    cpSync(join(root, 'Farol Novo'), join(gone, 'Farol'), { recursive: true })
    renameSync(join(root, 'Farol Novo'), join(root, 'indisponivel'))
    await choose(other.app, file)
    const out = await other.call('importBackup')
    assert.equal(out.projects, 3)
    assert.ok(existsSync(out.safety))
    const project = (await other.call('projects')).find((item) => item.name === 'Farol')
    assert.equal(project.folderOk, false)
    assert.equal((await other.call('settings')).gold, '#aa8800')
    const [attachment] = (await other.call('note', image.id)).attachments
    assert.ok(existsSync(join(target, 'anexos', `${attachment.id}.png`)))
    await other.call('connectFolder', project.id, join(gone, 'Farol'))
    await indexed(other.call)
    assert.deepEqual((await other.call('search', { text: 'pergaminho' })).map((hit) => hit.title), ['guia.md'])
    const decision = (await other.call('notes', { projectId: project.id, types: ['decisao'] }))[0]
    assert.equal((await other.call('note', decision.id)).links[0].available, true)
    writeFileSync(file, 'não é um zip')
    await assert.rejects(other.call('importBackup'), /backup/)
    assert.equal((await other.call('projects')).length, 3)
  } finally {
    await quit(other.app)
    rmSync(target, { recursive: true, force: true })
  }
})
