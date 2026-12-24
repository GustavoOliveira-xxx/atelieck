import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Space } from '../shared/types'
import { localDay, type Store } from './store'

function pdf(lines: string[]) {
  const encode = (text: string) => text.replace(/[\\()]/g, '\\$&')
  const stream = `BT /F1 13 Tf 60 760 Td 20 TL ${lines.map((line) => `(${encode(line)}) Tj T*`).join(' ')} ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'
  ]
  let out = '%PDF-1.4\n'
  const offsets = objects.map((object, i) => {
    const offset = Buffer.byteLength(out, 'latin1')
    out += `${i + 1} 0 obj\n${object}\nendobj\n`
    return offset
  })
  const start = Buffer.byteLength(out, 'latin1')
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

export function paragraphs(text: string) {
  return { type: 'doc', content: text.split('\n').map((line) => ({ type: 'paragraph', ...(line ? { content: [{ type: 'text', text: line }] } : {}) })) }
}

const PROJECTS: { name: string; space: Space; tags: string[]; description: string; files: Record<string, string | Buffer> }[] = [
  {
    name: 'ConneCK', space: 'pessoal', tags: ['web', 'comunidade'], description: 'Rede fictícia para encontrar parceiros de estudo.',
    files: {
      'docs/onboarding.md': '# Onboarding\n\nO cadastro tem duas etapas. A segunda pede apenas os temas de interesse.\n',
      'docs/pesquisa.pdf': pdf(['Pesquisa com participantes', 'O termo caleidoscópio aparece somente neste documento.', 'Sete de dez pessoas abandonaram o cadastro longo.']),
      'site/index.html': '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>ConneCK</title><link rel="stylesheet" href="estilo.css"><main><img src="marca.svg" alt="ConneCK" width="96"><h1>Encontre sua dupla de estudo</h1><p>Escolha três temas e comece.</p><a href="temas.html">Escolher temas</a></main></html>',
      'site/temas.html': '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Temas</title><link rel="stylesheet" href="estilo.css"><main><h1>Temas</h1><p>Redes, dados, design.</p><a href="index.html">Voltar</a></main></html>',
      'site/estilo.css': 'body{margin:0;background:#10202a;color:#e9f4f8;font:18px/1.6 system-ui}main{max-width:640px;margin:12vh auto;padding:0 24px}a{color:#2fd0f5}h1{font-size:44px;line-height:1.1}',
      'site/marca.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><circle cx="34" cy="48" r="22" fill="none" stroke="#f2b632" stroke-width="8"/><circle cx="62" cy="48" r="22" fill="none" stroke="#2fd0f5" stroke-width="8"/></svg>',
      'src/cadastro.ts': "export const etapas = ['conta', 'temas']\n"
    }
  },
  {
    name: 'TCC Bússola', space: 'escola', tags: ['pesquisa'], description: 'Trabalho fictício sobre orientação em bibliotecas.',
    files: { 'capitulos/metodo.md': '# Método\n\nEntrevistas semiestruturadas com doze visitantes.\n', 'referencias.bib': '@book{exemplo, title={Orientação espacial}, year={2020}}\n' }
  },
  {
    name: 'Painel de Turnos', space: 'trabalho', tags: ['interno'], description: 'Quadro fictício de turnos de uma equipe.',
    files: { 'README.md': '# Painel de Turnos\n\nMostra a escala da semana.\n' }
  },
  {
    name: 'Estação Orvalho', space: 'pessoal', tags: ['hardware'], description: 'Sensor fictício de umidade para plantas.',
    files: { 'firmware/leitura.ino': 'void setup() {}\nvoid loop() {}\n', 'notas/calibragem.md': '# Calibragem\n\nTrês leituras por hora.\n' }
  }
]

export function loadDemo(store: Store) {
  if (store.db.get('SELECT 1 FROM projects WHERE demo = 1')) return
  const root = join(store.dir, 'exemplos')
  const ids = PROJECTS.map((project) => {
    const folder = join(root, project.name)
    for (const [name, content] of Object.entries(project.files)) {
      mkdirSync(dirname(join(folder, name)), { recursive: true })
      writeFileSync(join(folder, name), content)
    }
    return store.createProject({ ...project, folder, demo: true }).id
  })
  const [conneck, tcc, painel, orvalho] = ids
  const note = (type: 'decisao' | 'nota' | 'ideia', projectId: string, title: string, text: string) =>
    store.saveNote({ type, projectId, title, text, doc: paragraphs(text) }).id
  const decision = note('decisao', conneck, 'Onboarding em duas etapas', 'O cadastro longo afastava as pessoas.\nFicam duas etapas: conta e temas de interesse.')
  const file = store.addFileRef(conneck, join(root, 'ConneCK', 'docs', 'onboarding.md'))
  store.addLink('nota', decision, 'arquivo', file, 'registrada em')
  const idea = note('ideia', conneck, 'Convite por QR code', 'Colar um código na biblioteca que abra a escolha de temas.')
  store.addLink('nota', idea, 'nota', decision, 'depende de')
  const method = note('decisao', tcc, 'Entrevistas em vez de questionário', 'As respostas abertas mostraram caminhos que o formulário escondia.')
  store.addLink('nota', method, 'arquivo', store.addFileRef(tcc, join(root, 'TCC Bússola', 'capitulos', 'metodo.md')), 'registrada em')
  note('decisao', painel, 'Escala semanal como tela inicial', 'A equipe abre o painel para saber quem está no turno.')
  note('nota', orvalho, 'Leituras por hora', 'Três leituras bastam para o vaso pequeno.')
  const task = (projectId: string, title: string, extra: object = {}) => store.saveTask({ projectId, title, ...extra })
  const page = task(conneck, 'Revisar o texto da página inicial', { due: localDay(Date.now(), 1), priority: 2, minutes: 30, stage: 'andamento' })
  store.saveTask({ parentId: page.id, title: 'Encurtar o título' })
  store.saveTask({ parentId: page.id, title: 'Conferir contraste do botão' })
  task(conneck, 'Desenhar a escolha de temas', { minutes: 60 })
  task(tcc, 'Entregar o capítulo de método', { due: localDay(Date.now(), 5), priority: 3, minutes: 90 })
  task(painel, 'Listar os turnos do sábado', { priority: 1, minutes: 25 })
  task(orvalho, 'Calibrar o segundo sensor', { minutes: 45 })
}

export function removeDemo(store: Store) {
  for (const row of store.db.all('SELECT id FROM projects WHERE demo = 1')) store.deleteProject(row.id)
  rmSync(join(store.dir, 'exemplos'), { recursive: true, force: true })
}
