import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { unzip, zip, type AsyncZippable, type Unzipped } from 'fflate'
import type { Row } from './db'
import type { Store } from './store'

const TABLES = ['projects', 'notes', 'tasks', 'file_refs', 'links', 'attachments', 'github_items', 'tabs', 'files', 'settings']
const FORMAT = 1

export async function createBackup(store: Store) {
  const data: Record<string, Row[]> = {}
  for (const table of TABLES) data[table] = store.db.all(`SELECT * FROM ${table} ${table === 'files' ? "WHERE tags <> '[]'" : ''}`)
  data.settings = data.settings.filter((row) => row.key !== 'idePath')
  const entries: AsyncZippable = {
    'manifesto.json': Buffer.from(JSON.stringify({ aplicativo: 'atelie-ck', formato: FORMAT, criado: new Date().toISOString() }, null, 2)),
    'dados.json': Buffer.from(JSON.stringify(data))
  }
  for (const row of data.attachments) {
    const path = join(store.attachmentsDir, basename(row.file))
    if (existsSync(path)) entries[`anexos/${basename(row.file)}`] = [readFileSync(path), { level: 0 }]
  }
  return new Promise<Uint8Array>((resolve, reject) => zip(entries, { level: 6 }, (error, out) => (error ? reject(error) : resolve(out))))
}

export async function restoreBackup(store: Store, content: Uint8Array) {
  let files: Unzipped
  try {
    files = await new Promise<Unzipped>((resolve, reject) => unzip(content, (error, out) => (error ? reject(error) : resolve(out))))
  } catch {
    throw new Error('O arquivo escolhido não é um backup legível.')
  }
  const read = (name: string) => (files[name] ? JSON.parse(Buffer.from(files[name]).toString('utf8')) : null)
  const manifest = read('manifesto.json')
  if (manifest?.aplicativo !== 'atelie-ck' || !files['dados.json']) throw new Error('O arquivo escolhido não é um backup do Ateliê CK.')
  if (manifest.formato > FORMAT) throw new Error('Este backup foi criado por uma versão mais nova.')
  const data = read('dados.json') as Record<string, Row[]>

  const safety = join(store.dir, 'copias')
  mkdirSync(safety, { recursive: true })
  const saved = join(safety, `antes-de-restaurar-${Date.now()}.zip`)
  writeFileSync(saved, await createBackup(store))
  for (const old of readdirSync(safety).sort().slice(0, -5)) rmSync(join(safety, old), { force: true })

  const { db } = store
  db.raw.exec('PRAGMA foreign_keys = OFF')
  try {
    db.tx(() => {
      for (const table of [...TABLES].reverse()) db.run(`DELETE FROM ${table}`)
      for (const table of TABLES) {
        const columns = db.all(`PRAGMA table_info(${table})`).map((column) => column.name as string)
        for (const row of data[table] ?? []) {
          const used = columns.filter((column) => column in row)
          db.run(`INSERT INTO ${table}(${used.join(',')}) VALUES(${used.map(() => '?').join(',')})`, ...used.map((column) => row[column]))
        }
      }
      if (db.all('PRAGMA foreign_key_check').length) throw new Error('O backup tem vínculos inconsistentes. Nada foi alterado.')
    })
  } finally {
    db.raw.exec('PRAGMA foreign_keys = ON')
  }
  for (const [name, bytes] of Object.entries(files))
    if (/^anexos\/[\w-]+\.(png|jpg|webp|gif)$/.test(name)) writeFileSync(join(store.attachmentsDir, basename(name)), bytes)
  store.rebuildIndex()
  store.onScan(store.scannable())
  return { projects: data.projects.length, notes: data.notes.length, tasks: data.tasks.length, safety: saved }
}
