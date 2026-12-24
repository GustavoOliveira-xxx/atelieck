import { parentPort, workerData } from 'node:worker_threads'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { Database, type Row } from './db'
import { exclusion, extension, fileKind, isIgnoredDir, isSecret, PDF_LIMIT, TEXT_LIMIT } from './rules'
import { isFolder } from './identity'

const db = new Database(workerData.path)
const queue: string[] = []
let running = false

interface Policy {
  mode: string
  folder: string | null
  skip: (rel: string) => boolean
}

function policy(id: string): Policy | null {
  const project = db.get('SELECT folder, mode, excluded, archived FROM projects WHERE id = ?', id) as Row | undefined
  if (!project) return null
  const general = db.get("SELECT value FROM settings WHERE key = 'globalExcluded'") as Row | undefined
  return {
    mode: project.mode,
    folder: project.folder,
    skip: exclusion([...JSON.parse(project.excluded), ...(general ? JSON.parse(general.value) : [])])
  }
}

let pdfjs: Promise<any> | null = null

async function loadPdf() {
  const scope = globalThis as any
  scope.DOMMatrix ??= class {}
  scope.Path2D ??= class {}
  scope.ImageData ??= class {}
  scope.pdfjsWorker = await import('pdfjs-dist/legacy/build/pdf.worker.mjs' as string)
  return import('pdfjs-dist/legacy/build/pdf.mjs')
}

async function pdfText(path: string) {
  pdfjs ??= loadPdf()
  const lib = await pdfjs
  const task = lib.getDocument({ data: new Uint8Array(await readFile(path)), verbosity: 0, useSystemFonts: false })
  try {
    const doc = await task.promise
    const parts: string[] = []
    let size = 0
    for (let n = 1; n <= doc.numPages && size < TEXT_LIMIT; n++) {
      const page = await doc.getPage(n)
      const content = await page.getTextContent()
      const text = content.items.map((item: any) => (item.str ?? '') + (item.hasEOL ? '\n' : ' ')).join('')
      parts.push(text)
      size += text.length
      page.cleanup()
      if (n % 5 === 0) await sleep(2)
    }
    return parts.join('\n')
  } finally {
    await task.destroy()
  }
}

async function extract(path: string, size: number) {
  const kind = fileKind(path)
  if (kind === 'pdf' && size <= PDF_LIMIT) return pdfText(path)
  if ((kind === 'texto' || kind === 'html') && size <= TEXT_LIMIT) {
    const buffer = await readFile(path)
    if (buffer.includes(0)) return ''
    const text = buffer.toString('utf8')
    return kind === 'html' ? text.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ') : text
  }
  return ''
}

async function* walk(root: string, rel: string, skip: (rel: string) => boolean): AsyncGenerator<string> {
  let entries
  try {
    entries = await readdir(join(root, rel), { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    const path = rel ? `${rel}/${entry.name}` : entry.name
    if (isSecret(entry.name) || skip(path)) continue
    if (entry.isDirectory()) {
      if (!isIgnoredDir(entry.name)) yield* walk(root, path, skip)
    } else if (entry.isFile()) yield path
  }
}

function removeFile(id: number) {
  db.dropDoc('arquivo', String(id))
  db.run('DELETE FROM files WHERE id = ?', id)
}

async function scan(id: string) {
  const rules = policy(id)
  if (!rules) return
  if (rules.mode === 'referencias') {
    db.tx(() => db.all('SELECT id FROM files WHERE project_id = ?', id).forEach((row) => removeFile(row.id)))
    return
  }
  if (!isFolder(rules.folder)) return
  const root = rules.folder
  const known = new Map(db.all('SELECT * FROM files WHERE project_id = ?', id).map((row) => [row.rel, row]))
  let done = 0
  for await (const rel of walk(root, '', rules.skip)) {
    const row = known.get(rel)
    known.delete(rel)
    let info
    try {
      info = await stat(join(root, rel))
    } catch {
      continue
    }
    const mtime = Math.floor(info.mtimeMs)
    const wants = rules.mode === 'completo' ? 1 : 0
    done++
    if (done % 100 === 0) report(id, done)
    if (row && row.mtime === mtime && row.size === info.size && row.extracted === wants) {
      if (done % 400 === 0) await sleep(1)
      continue
    }
    let body = ''
    if (wants) {
      try {
        body = await extract(join(root, rel), info.size)
      } catch {
        body = ''
      }
    }
    const stop = db.tx(() => {
      const now = policy(id)
      if (!now || now.folder !== root || now.mode !== rules.mode) return true
      if (now.skip(rel)) return false
      db.run(
        `INSERT INTO files(project_id, rel, size, mtime, extracted) VALUES(?,?,?,?,?)
         ON CONFLICT(project_id, rel) DO UPDATE SET size = excluded.size, mtime = excluded.mtime, extracted = excluded.extracted`,
        id, rel, info.size, mtime, wants
      )
      const file = db.get('SELECT id, tags FROM files WHERE project_id = ? AND rel = ?', id, rel) as Row
      const tags = JSON.parse(file.tags).join(' ')
      db.putDoc('arquivo', String(file.id), id, rel.split('/').pop()!, `${rel} ${extension(rel)}`, `${tags}\n${body}`.trim())
      return false
    })
    if (stop) return
    await sleep(body.length > 50000 ? 12 : 2)
  }
  if (!isFolder(root)) return
  db.tx(() => {
    const now = policy(id)
    if (now?.folder === root) for (const row of known.values()) removeFile(row.id)
  })
}

function report(project: string | null, done = 0, error: string | null = null) {
  parentPort!.postMessage({ running: project !== null, project, done, queued: queue.length, error })
}

async function drain() {
  if (running) return
  running = true
  let error: string | null = null
  while (queue.length) {
    const id = queue.shift()!
    report(id)
    try {
      await scan(id)
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause)
    }
  }
  running = false
  report(null, 0, error)
}

parentPort!.on('message', (message: { scan: string[] }) => {
  for (const id of message.scan) if (!queue.includes(id)) queue.push(id)
  void drain()
})
