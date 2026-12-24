import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import {
  DEFAULT_SETTINGS, DEFAULT_STAGES, type Attachment, type Cover, type EntityType, type FilePreview, type GraphEdge, type GraphNode,
  type ImportCandidate, type ImportChoice, type LinkView, type Note, type NoteDetail, type NoteInput, type Project, type SearchHit,
  type SearchQuery, type Settings, type Space, type Stage, type Suggestion, type Task, type TaskInput
} from '../shared/types'
import { Database, type Row } from './db'
import { childFolders, folderIdentity, gitIdentity, isFolder, markers, repoName } from './identity'
import { exclusion, fileKind, imageMime, inside, isSecret, normalizeRule, toRel } from './rules'

const PATTERNS: Cover['pattern'][] = ['circuito', 'orbita', 'laminas', 'malha', 'pulso', 'escala']
const COLORS: [string, string][] = [
  ['#1d3a46', '#2fd0f5'], ['#453415', '#f2b632'], ['#3b1f3d', '#e58bff'], ['#173b2c', '#5fe0a0'], ['#46231b', '#ff8a5c'],
  ['#20294f', '#8aa4ff'], ['#3f1c29', '#ff7a9c'], ['#2f3a1a', '#c4e05a']
]
const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }

export function localDay(time = Date.now(), offset = 0) {
  const date = new Date(time)
  date.setDate(date.getDate() + offset)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function hash(text: string) {
  let value = 7
  for (const char of text) value = (value * 31 + char.codePointAt(0)!) >>> 0
  return value
}

export function defaultCover(name: string): Cover {
  const seed = hash(name)
  const [color, accent] = COLORS[seed % COLORS.length]
  return { pattern: PATTERNS[(seed >> 4) % PATTERNS.length], color, accent, icon: name.trim().slice(0, 2).toUpperCase(), image: null }
}

export class Store {
  onScan: (ids: string[]) => void = () => {}

  constructor(
    readonly db: Database,
    readonly dir: string
  ) {
    mkdirSync(this.attachmentsDir, { recursive: true })
  }

  get attachmentsDir() {
    return join(this.dir, 'anexos')
  }

  settings(): Settings {
    const saved = Object.fromEntries(this.db.all('SELECT key, value FROM settings').map((row) => [row.key, JSON.parse(row.value)]))
    return { ...DEFAULT_SETTINGS, ...saved }
  }

  saveSettings(patch: Partial<Settings>) {
    this.db.tx(() => {
      for (const [key, value] of Object.entries(patch)) {
        if (key in DEFAULT_SETTINGS)
          this.db.run('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value))
      }
      if (patch.globalExcluded) for (const row of this.db.all('SELECT id FROM projects')) this.applyExclusions(row.id)
    })
    if (patch.globalExcluded) this.onScan(this.scannable())
    return this.settings()
  }

  scannable() {
    return this.db.all("SELECT id FROM projects WHERE folder IS NOT NULL AND mode <> 'referencias'").map((row) => row.id as string)
  }

  private project(row: Row): Project {
    const decision = this.db.get(
      "SELECT id, title, updated_at AS updatedAt FROM notes WHERE project_id = ? AND type = 'decisao' ORDER BY updated_at DESC LIMIT 1", row.id
    ) as Project['lastDecision'] | undefined
    const open = this.db.get("SELECT count(*) AS n FROM tasks WHERE project_id = ? AND parent_id IS NULL AND cat <> 'fim'", row.id) as Row
    return {
      id: row.id, name: row.name, space: row.space, description: row.description, parentId: row.parent_id, tags: JSON.parse(row.tags),
      cover: JSON.parse(row.cover), archived: !!row.archived, folder: row.folder, folderOk: !row.folder || isFolder(row.folder), repo: row.repo,
      url: row.url, lastUrl: row.last_url, lastTitle: row.last_title, mode: row.mode, excluded: JSON.parse(row.excluded),
      stages: JSON.parse(row.stages), importance: row.importance, demo: !!row.demo, syncedAt: row.synced_at, createdAt: row.created_at,
      updatedAt: row.updated_at, openTasks: open.n, lastDecision: decision ? { ...decision } : null
    }
  }

  projects(archived = false) {
    return this.db
      .all('SELECT * FROM projects WHERE archived = ? ORDER BY updated_at DESC, name', archived ? 1 : 0)
      .map((row) => this.project(row))
  }

  getProject(id: string) {
    const row = this.db.get('SELECT * FROM projects WHERE id = ?', id)
    return row ? this.project(row) : null
  }

  private touch(id: string | null | undefined) {
    if (id) this.db.run('UPDATE projects SET updated_at = ? WHERE id = ?', Date.now(), id)
  }

  createProject(input: {
    name: string; space?: Space; folder?: string | null; repo?: string | null; mode?: Project['mode']; description?: string; demo?: boolean
    identity?: string | null; gitRoot?: string | null; parentId?: string | null; tags?: string[]; url?: string | null; importance?: number; cover?: Partial<Cover>
  }) {
    const name = input.name.trim()
    if (!name) throw new Error('Informe o nome do projeto.')
    const id = randomUUID()
    const now = Date.now()
    this.db.tx(() => {
      this.db.run(
        `INSERT INTO projects(id, name, space, description, parent_id, tags, cover, folder, folder_identity, git_root, repo, url, mode, stages, importance, demo, created_at, updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id, name, input.space ?? 'pessoal', input.description ?? '', input.parentId ?? null, JSON.stringify(input.tags ?? []),
        JSON.stringify({ ...defaultCover(name), ...input.cover }), input.folder ?? null, input.identity ?? (input.folder ? folderIdentity(input.folder) : null),
        input.gitRoot ?? null, input.repo ?? null, input.url ?? null, input.mode ?? 'completo', JSON.stringify(DEFAULT_STAGES), input.importance ?? 1,
        input.demo ? 1 : 0, now, now
      )
      this.indexProject(id)
    })
    if (input.folder) this.onScan([id])
    return this.getProject(id)!
  }

  updateProject(id: string, patch: Partial<Project>) {
    const columns: Record<string, string> = {
      name: 'name', space: 'space', description: 'description', parentId: 'parent_id', url: 'url', repo: 'repo', mode: 'mode',
      importance: 'importance', lastUrl: 'last_url', lastTitle: 'last_title'
    }
    const current = this.getProject(id)
    if (!current) throw new Error('Projeto não encontrado.')
    if (patch.name !== undefined && !patch.name.trim()) throw new Error('Informe o nome do projeto.')
    if (patch.parentId) {
      let cursor: string | null = patch.parentId
      while (cursor) {
        if (cursor === id) throw new Error('Um projeto não pode fazer parte dele mesmo.')
        cursor = (this.db.get('SELECT parent_id FROM projects WHERE id = ?', cursor) as Row | undefined)?.parent_id ?? null
      }
    }
    this.db.tx(() => {
      for (const [key, column] of Object.entries(columns))
        if (key in patch) this.db.run(`UPDATE projects SET ${column} = ? WHERE id = ?`, (patch as Row)[key] ?? null, id)
      for (const key of ['tags', 'cover', 'excluded'] as const)
        if (patch[key]) {
          const value = key === 'excluded' ? patch.excluded!.map(normalizeRule).filter(Boolean) : patch[key]
          this.db.run(`UPDATE projects SET ${key} = ? WHERE id = ?`, JSON.stringify(value), id)
        }
      if (patch.archived !== undefined) this.db.run('UPDATE projects SET archived = ? WHERE id = ?', patch.archived ? 1 : 0, id)
      if (patch.stages) this.saveStages(id, patch.stages)
      if (patch.mode || patch.excluded) this.applyExclusions(id)
      this.touch(id)
      this.indexProject(id)
    })
    if (patch.mode || patch.excluded) this.onScan([id])
    return this.getProject(id)!
  }

  private saveStages(id: string, stages: Stage[]) {
    if (!stages.some((s) => s.cat === 'inicio') || !stages.some((s) => s.cat === 'fim'))
      throw new Error('Mantenha ao menos uma etapa inicial e uma etapa de conclusão.')
    this.db.run('UPDATE projects SET stages = ? WHERE id = ?', JSON.stringify(stages), id)
    for (const task of this.db.all('SELECT id, stage, cat FROM tasks WHERE project_id = ?', id)) {
      const stage = stages.find((s) => s.id === task.stage) ?? stages.find((s) => s.cat === task.cat) ?? stages[0]
      this.db.run('UPDATE tasks SET stage = ?, cat = ? WHERE id = ?', stage.id, stage.cat, task.id)
    }
  }

  private applyExclusions(id: string) {
    const row = this.db.get('SELECT mode, excluded FROM projects WHERE id = ?', id) as Row
    const skip = exclusion([...JSON.parse(row.excluded), ...this.settings().globalExcluded])
    for (const file of this.db.all('SELECT id, rel, tags FROM files WHERE project_id = ?', id)) {
      if (row.mode === 'referencias' || skip(file.rel)) {
        this.db.dropDoc('arquivo', String(file.id))
        this.db.run('DELETE FROM files WHERE id = ?', file.id)
      } else if (row.mode === 'nomes') {
        this.db.putDoc('arquivo', String(file.id), id, basename(file.rel), file.rel, JSON.parse(file.tags).join(' '))
        this.db.run('UPDATE files SET extracted = 0 WHERE id = ?', file.id)
      }
    }
  }

  private indexProject(id: string) {
    const row = this.db.get('SELECT * FROM projects WHERE id = ?', id) as Row
    this.db.putDoc('projeto', id, id, row.name, [row.folder, row.repo, row.url].filter(Boolean).join(' '), `${JSON.parse(row.tags).join(' ')}\n${row.description}`)
  }

  deleteProject(id: string) {
    const files: string[] = []
    this.db.tx(() => {
      const owners = [
        ...this.db.all('SELECT id FROM notes WHERE project_id = ?', id).map((r) => ['nota', r.id]),
        ...this.db.all('SELECT id FROM tasks WHERE project_id = ?', id).map((r) => ['tarefa', r.id]),
        ...this.db.all('SELECT id FROM file_refs WHERE project_id = ?', id).map((r) => ['arquivo', r.id]),
        ['projeto', id]
      ]
      for (const [type, ref] of owners) {
        this.db.run('DELETE FROM links WHERE (src_type = ? AND src_id = ?) OR (dst_type = ? AND dst_id = ?)', type, ref, type, ref)
        files.push(...this.dropAttachments(type, ref))
      }
      this.db.run('DELETE FROM fts WHERE rowid IN (SELECT id FROM docs WHERE project_id = ?)', id)
      this.db.run('DELETE FROM docs WHERE project_id = ?', id)
      this.db.run('DELETE FROM projects WHERE id = ?', id)
    })
    this.unlink(files)
  }

  async scanRoot(root: string): Promise<ImportCandidate[]> {
    if (!isFolder(root)) throw new Error('A pasta escolhida não está disponível.')
    const folders: string[] = []
    for (const path of childFolders(root)) {
      if (markers(path).length) {
        folders.push(path)
        continue
      }
      let nested: string[] = []
      try {
        nested = childFolders(path).filter((child) => markers(child).length)
      } catch {
        nested = []
      }
      folders.push(...(nested.length ? nested : [path]))
    }
    const out: ImportCandidate[] = []
    for (const path of folders.slice(0, 400)) {
      const { gitRoot, repo } = await gitIdentity(path)
      out.push({ path, name: basename(path), markers: markers(path), remote: repo, ...this.matchFolder(path, gitRoot, repo) })
    }
    return out
  }

  private matchFolder(path: string, gitRoot: string | null, repo: string | null): Pick<ImportCandidate, 'status' | 'matches'> {
    const rows = this.db.all('SELECT id, name, folder, folder_identity, git_root, repo FROM projects')
    const target = resolve(path).toLowerCase()
    const pick = (list: Row[]) => list.map((row) => ({ id: row.id as string, name: row.name as string }))
    const same = rows.filter((row) => row.folder && resolve(row.folder).toLowerCase() === target)
    if (same.length) return { status: 'cadastrado', matches: pick(same.slice(0, 1)) }
    const identity = folderIdentity(path)
    const missing = rows.filter((row) => !isFolder(row.folder))
    const moved = missing.filter((row) => row.folder && row.folder_identity === identity)
    if (moved.length === 1) return { status: 'reconectar', matches: pick(moved) }
    const byGit = missing.filter((row) => (gitRoot && row.git_root === gitRoot) || (repo && row.repo?.toLowerCase() === repo.toLowerCase()))
    if (byGit.length === 1) return { status: 'reconectar', matches: pick(byGit) }
    const byName = missing.filter((row) => row.folder && basename(row.folder).toLowerCase() === basename(path).toLowerCase())
    const options = [...new Map([...moved, ...byGit, ...byName].map((row) => [row.id, row])).values()]
    return options.length ? { status: 'ambiguo', matches: pick(options) } : { status: 'novo', matches: [] }
  }

  async importFolders(choices: ImportChoice[]) {
    const ids: string[] = []
    for (const choice of choices) {
      if (choice.projectId) {
        ids.push((await this.connectFolder(choice.projectId, choice.path)).id)
        continue
      }
      const { gitRoot, repo } = await gitIdentity(choice.path)
      const match = this.matchFolder(choice.path, gitRoot, repo)
      if (match.status === 'cadastrado') ids.push(match.matches[0].id)
      else if (match.status === 'reconectar') ids.push((await this.connectFolder(match.matches[0].id, choice.path)).id)
      else ids.push(this.createProject({ name: choice.name, space: choice.space, mode: choice.mode, folder: choice.path, gitRoot, repo }).id)
    }
    return ids
  }

  async connectFolder(id: string, path: string) {
    if (!isFolder(path)) throw new Error('A pasta escolhida não está disponível.')
    const other = this.db.all('SELECT id, name, folder FROM projects WHERE folder IS NOT NULL AND id <> ?', id)
      .find((row) => resolve(row.folder).toLowerCase() === resolve(path).toLowerCase())
    if (other) throw new Error(`Esta pasta já pertence ao projeto ${other.name}.`)
    const { gitRoot, repo } = await gitIdentity(path)
    this.db.tx(() => {
      this.db.run(
        'UPDATE projects SET folder = ?, folder_identity = ?, git_root = COALESCE(?, git_root), repo = COALESCE(repo, ?) WHERE id = ?',
        path, folderIdentity(path), gitRoot, repo, id
      )
      for (const ref of this.db.all('SELECT id, path FROM file_refs WHERE project_id = ? AND rel IS NULL', id))
        if (inside(path, ref.path)) this.db.run('UPDATE file_refs SET rel = ? WHERE id = ?', toRel(path, ref.path), ref.id)
      this.indexProject(id)
    })
    this.onScan([id])
    return this.getProject(id)!
  }

  async reconnectMoved() {
    const missing = this.db.all('SELECT id, folder FROM projects WHERE folder IS NOT NULL').filter((row) => !isFolder(row.folder))
    if (!missing.length) return []
    const roots = new Set([...this.settings().roots, ...missing.map((row) => resolve(row.folder, '..'))].filter(isFolder))
    const done: string[] = []
    for (const root of roots) {
      let folders: string[] = []
      try {
        folders = childFolders(root).slice(0, 400)
      } catch {
        continue
      }
      for (const path of folders) {
        const identity = folderIdentity(path)
        const row = missing.find((item) => !done.includes(item.id) && (this.db.get('SELECT folder_identity AS i FROM projects WHERE id = ?', item.id) as Row).i === identity)
        if (row && identity) {
          await this.connectFolder(row.id, path)
          done.push(row.id)
        }
      }
    }
    return done
  }

  notes(filter: { projectId?: string | null; types?: string[]; inbox?: boolean; limit?: number } = {}): Note[] {
    const where = ['1 = 1']
    const params: any[] = []
    if (filter.inbox) where.push('project_id IS NULL')
    else if (filter.projectId) {
      where.push('project_id = ?')
      params.push(filter.projectId)
    }
    if (filter.types?.length) {
      where.push(`type IN (${filter.types.map(() => '?').join(',')})`)
      params.push(...filter.types)
    }
    return this.db
      .all(`SELECT * FROM notes WHERE ${where.join(' AND ')} ORDER BY updated_at DESC LIMIT ?`, ...params, filter.limit ?? 300)
      .map((row) => ({ ...this.note(row), doc: null, text: row.text.slice(0, 240) }))
  }

  private note(row: Row): Note {
    return {
      id: row.id, type: row.type, title: row.title, doc: JSON.parse(row.doc), text: row.text, projectId: row.project_id, day: row.day,
      createdAt: row.created_at, updatedAt: row.updated_at
    }
  }

  getNote(id: string): NoteDetail | null {
    const row = this.db.get('SELECT * FROM notes WHERE id = ?', id)
    return row ? { ...this.note(row), links: this.links('nota', id), attachments: this.attachments('nota', id) } : null
  }

  journal(projectId: string, day: string) {
    const row = this.db.get("SELECT id FROM notes WHERE type = 'diario' AND project_id = ? AND day = ?", projectId, day)
    return row ? this.getNote(row.id) : null
  }

  saveNote(input: NoteInput): NoteDetail {
    const now = Date.now()
    if (input.type === 'diario' && (!input.projectId || !input.day)) throw new Error('O registro do dia precisa de um projeto.')
    const text = input.text.trim()
    const title = input.title.trim() || text.split('\n')[0]?.slice(0, 90) || 'Sem título'
    const id = this.db.tx(() => {
      const existing = input.id
        ? this.db.get('SELECT id FROM notes WHERE id = ?', input.id)
        : input.type === 'diario'
          ? this.db.get("SELECT id FROM notes WHERE type = 'diario' AND project_id = ? AND day = ?", input.projectId, input.day!)
          : undefined
      const noteId = existing?.id ?? input.id ?? randomUUID()
      this.db.run(
        `INSERT INTO notes(id, type, title, doc, text, project_id, day, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET type = excluded.type, title = excluded.title, doc = excluded.doc, text = excluded.text,
         project_id = excluded.project_id, day = excluded.day, updated_at = excluded.updated_at`,
        noteId, input.type, title, JSON.stringify(input.doc), text, input.projectId, input.type === 'diario' ? input.day! : null, now, now
      )
      if (input.inline) {
        this.db.run("DELETE FROM links WHERE src_type = 'nota' AND src_id = ? AND origin = 'texto'", noteId)
        for (const link of input.inline) if (this.entity(link.type, link.ref)) this.insertLink('nota', noteId, link.type, link.ref, 'menciona', 'texto')
      }
      for (const match of JSON.stringify(input.doc).matchAll(/\/_anexo\/([\w-]+)/g))
        this.db.run("UPDATE attachments SET owner_type = 'nota', owner_id = ? WHERE id = ? AND owner_id IS NULL", noteId, match[1])
      this.db.putDoc('nota', noteId, input.projectId, title, input.day ?? '', text)
      this.touch(input.projectId)
      return noteId as string
    })
    return this.getNote(id)!
  }

  deleteNote(id: string) {
    const files = this.db.tx(() => {
      this.db.run("DELETE FROM links WHERE (src_type = 'nota' AND src_id = ?) OR (dst_type = 'nota' AND dst_id = ?)", id, id)
      this.db.dropDoc('nota', id)
      this.db.run('DELETE FROM notes WHERE id = ?', id)
      return this.dropAttachments('nota', id)
    })
    this.unlink(files)
  }

  private entity(type: EntityType, ref: string): { title: string; projectId: string | null; sub: string; available: boolean } | null {
    if (type === 'nota') {
      const row = this.db.get('SELECT title, project_id, type FROM notes WHERE id = ?', ref)
      return row ? { title: row.title, projectId: row.project_id, sub: row.type, available: true } : null
    }
    if (type === 'tarefa') {
      const row = this.db.get('SELECT title, project_id, cat FROM tasks WHERE id = ?', ref)
      return row ? { title: row.title, projectId: row.project_id, sub: row.cat, available: true } : null
    }
    if (type === 'projeto') {
      const row = this.db.get('SELECT name, space FROM projects WHERE id = ?', ref)
      return row ? { title: row.name, projectId: ref, sub: row.space, available: true } : null
    }
    const row = this.db.get('SELECT * FROM file_refs WHERE id = ?', ref)
    if (!row) return null
    const path = this.refPath(row)
    return { title: basename(path), projectId: row.project_id, sub: path, available: existsSync(path) }
  }

  private insertLink(srcType: EntityType, src: string, dstType: EntityType, dst: string, relation: string, origin: 'painel' | 'texto') {
    if (srcType === dstType && src === dst) throw new Error('Um registro não pode apontar para ele mesmo.')
    this.db.run(
      `INSERT INTO links VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(src_type, src_id, dst_type, dst_id, origin) DO UPDATE SET relation = excluded.relation`,
      randomUUID(), srcType, src, dstType, dst, relation, origin, Date.now()
    )
  }

  addLink(srcType: EntityType, src: string, dstType: EntityType, dst: string, relation = 'relacionado a') {
    if (!this.entity(srcType, src) || !this.entity(dstType, dst)) throw new Error('O item vinculado não existe mais.')
    this.insertLink(srcType, src, dstType, dst, relation, 'painel')
    return this.links(srcType, src)
  }

  removeLink(id: string) {
    this.db.run('DELETE FROM links WHERE id = ?', id)
  }

  links(type: EntityType, ref: string): LinkView[] {
    const rows = this.db.all('SELECT * FROM links WHERE (src_type = ? AND src_id = ?) OR (dst_type = ? AND dst_id = ?) ORDER BY created_at', type, ref, type, ref)
    return rows.flatMap((row) => {
      const out = row.src_type === type && row.src_id === ref
      const otherType = (out ? row.dst_type : row.src_type) as EntityType
      const otherRef = out ? row.dst_id : row.src_id
      const entity = this.entity(otherType, otherRef)
      if (!entity) return []
      return [{
        id: row.id, type: otherType, ref: otherRef, title: entity.title, relation: row.relation, direction: out ? 'saida' : 'entrada',
        origin: row.origin, available: entity.available
      } as LinkView]
    })
  }

  private refPath(row: Row): string {
    if (row.rel !== null && row.project_id) {
      const project = this.db.get('SELECT folder FROM projects WHERE id = ?', row.project_id)
      if (project?.folder) return join(project.folder, row.rel)
    }
    return row.path
  }

  addFileRef(projectId: string | null, path: string) {
    if (!existsSync(path)) throw new Error('O arquivo não está disponível.')
    if (isSecret(path)) throw new Error('Arquivos de credenciais não podem ser vinculados.')
    let owner = projectId ? this.getProject(projectId) : null
    if (!owner?.folder || !inside(owner.folder, path)) owner = this.projects().find((p) => p.folder && inside(p.folder, path)) ?? owner
    const rel = owner?.folder && inside(owner.folder, path) ? toRel(owner.folder, path) : null
    const existing = rel !== null
      ? this.db.get('SELECT id FROM file_refs WHERE project_id = ? AND rel = ?', owner!.id, rel)
      : this.db.get('SELECT id FROM file_refs WHERE path = ? AND rel IS NULL', path)
    if (existing) return existing.id as string
    const id = randomUUID()
    this.db.tx(() => {
      this.db.run('INSERT INTO file_refs VALUES(?,?,?,?,?)', id, owner?.id ?? null, rel, path, Date.now())
      this.db.putDoc('referencia', id, owner?.id ?? null, basename(path), rel ?? path, '')
    })
    return id
  }

  fileRefFromHandle(handle: string) {
    if (handle.startsWith('r:')) return handle.slice(2)
    const file = this.locate(handle)
    return this.addFileRef(file.projectId, file.path)
  }

  locate(handle: string): { path: string; projectId: string | null } {
    const [kind, ref] = [handle.slice(0, 2), handle.slice(2)]
    if (kind === 'f:') {
      const row = this.db.get('SELECT f.rel, p.folder, p.id FROM files f JOIN projects p ON p.id = f.project_id WHERE f.id = ?', Number(ref))
      if (row?.folder) return { path: join(row.folder, row.rel), projectId: row.id }
    }
    if (kind === 'r:') {
      const row = this.db.get('SELECT * FROM file_refs WHERE id = ?', ref)
      if (row) return { path: this.refPath(row), projectId: row.project_id }
    }
    throw new Error('O arquivo não está mais cadastrado.')
  }

  preview(handle: string): Omit<FilePreview, 'text'> {
    const { path, projectId } = this.locate(handle)
    const kind = fileKind(path)
    const available = existsSync(path) && statSync(path).isFile()
    return {
      id: handle, source: handle.startsWith('r:') ? 'referencia' : 'indice', name: basename(path), path, kind, available, projectId,
      url: available && (kind === 'imagem' || kind === 'pdf') ? `/_arquivo/${encodeURIComponent(handle)}` : null
    }
  }

  tagFile(handle: string, tags: string[]) {
    const id = Number(handle.slice(2))
    const row = handle.startsWith('f:') && this.db.get('SELECT * FROM files WHERE id = ?', id)
    if (!row) throw new Error('Somente arquivos indexados aceitam etiquetas.')
    this.db.tx(() => {
      const before = JSON.parse(row.tags).join(' ')
      const doc = this.db.get("SELECT fts.body FROM fts JOIN docs ON docs.id = fts.rowid WHERE docs.kind = 'arquivo' AND docs.ref = ?", String(id))
      const body = (doc?.body ?? '').slice(before.length).trim()
      this.db.run('UPDATE files SET tags = ? WHERE id = ?', JSON.stringify(tags), id)
      this.db.putDoc('arquivo', String(id), row.project_id, basename(row.rel), row.rel, `${tags.join(' ')}\n${body}`.trim())
    })
  }

  fileTags(handle: string): string[] {
    if (!handle.startsWith('f:')) return []
    return JSON.parse(this.db.get('SELECT tags FROM files WHERE id = ?', Number(handle.slice(2)))?.tags ?? '[]')
  }

  projectFiles(id: string, text = '') {
    return this.db
      .all('SELECT id, rel, mtime, size FROM files WHERE project_id = ? AND rel LIKE ? ORDER BY mtime DESC LIMIT 80', id, `%${text}%`)
      .map((row) => ({ handle: `f:${row.id}`, rel: row.rel as string, mtime: row.mtime as number, size: row.size as number }))
  }

  addAttachment(data: Uint8Array, mime: string, name: string, owner?: { type: 'nota' | 'tarefa' | 'projeto'; id: string } | null, sourceUrl?: string | null) {
    const ext = EXT[mime]
    if (!ext) throw new Error('Formato de imagem não aceito.')
    if (data.byteLength > 40 * 1024 * 1024) throw new Error('A imagem passa de 40 MB.')
    const id = randomUUID()
    const file = `${id}.${ext}`
    writeFileSync(join(this.attachmentsDir, file), data)
    this.db.tx(() => {
      this.db.run('INSERT INTO attachments VALUES(?,?,?,?,?,?,?,?,?)', id, owner?.type ?? null, owner?.id ?? null, file, name, mime, '[]', sourceUrl ?? null, Date.now())
      this.indexAttachment(id)
      if (owner?.type === 'tarefa') this.touchTask(owner.id)
    })
    return this.attachment(this.db.get('SELECT * FROM attachments WHERE id = ?', id)!)
  }

  attachFile(path: string, owner: { type: 'nota' | 'tarefa' | 'projeto'; id: string }) {
    const mime = imageMime(path)
    if (!mime || !EXT[mime]) throw new Error('Escolha uma imagem PNG, JPG, WebP ou GIF.')
    const id = randomUUID()
    const file = `${id}.${EXT[mime]}`
    copyFileSync(path, join(this.attachmentsDir, file))
    this.db.run('INSERT INTO attachments VALUES(?,?,?,?,?,?,?,?,?)', id, owner.type, owner.id, file, basename(path), mime, '[]', null, Date.now())
    this.indexAttachment(id)
    return this.attachment(this.db.get('SELECT * FROM attachments WHERE id = ?', id)!)
  }

  private touchTask(id: string) {
    this.db.run('UPDATE tasks SET updated_at = ? WHERE id = ?', Date.now(), id)
  }

  private indexAttachment(id: string) {
    const row = this.db.get('SELECT * FROM attachments WHERE id = ?', id)!
    this.db.putDoc('anexo', id, this.ownerProject(row), row.name, row.source_url ?? '', JSON.parse(row.tags).join(' '))
  }

  private ownerProject(row: Row): string | null {
    if (row.owner_type === 'projeto') return row.owner_id
    return row.owner_id ? (this.entity(row.owner_type, row.owner_id)?.projectId ?? null) : null
  }

  private attachment(row: Row): Attachment {
    return {
      id: row.id, ownerType: row.owner_type, ownerId: row.owner_id, name: row.name, mime: row.mime, tags: JSON.parse(row.tags),
      sourceUrl: row.source_url, createdAt: row.created_at
    }
  }

  attachments(type: string, id: string) {
    return this.db.all('SELECT * FROM attachments WHERE owner_type = ? AND owner_id = ? ORDER BY created_at', type, id).map((row) => this.attachment(row))
  }

  getAttachment(id: string) {
    const row = this.db.get('SELECT * FROM attachments WHERE id = ?', id)
    return row ? this.attachment(row) : null
  }

  attachmentPath(id: string) {
    const row = this.db.get('SELECT file FROM attachments WHERE id = ?', id)
    return row ? join(this.attachmentsDir, basename(row.file)) : null
  }

  tagAttachment(id: string, tags: string[]) {
    this.db.run('UPDATE attachments SET tags = ? WHERE id = ?', JSON.stringify(tags), id)
    this.indexAttachment(id)
  }

  removeAttachment(id: string) {
    const row = this.db.get('SELECT file FROM attachments WHERE id = ?', id)
    if (!row) return
    this.db.tx(() => {
      this.db.dropDoc('anexo', id)
      this.db.run('DELETE FROM attachments WHERE id = ?', id)
    })
    this.unlink([row.file])
  }

  private dropAttachments(type: string, id: string) {
    return this.db.all('SELECT id, file FROM attachments WHERE owner_type = ? AND owner_id = ?', type, id).map((row) => {
      this.db.dropDoc('anexo', row.id)
      this.db.run('DELETE FROM attachments WHERE id = ?', row.id)
      return row.file as string
    })
  }

  private unlink(files: string[]) {
    for (const file of files) rmSync(join(this.attachmentsDir, basename(file)), { force: true })
  }

  private stages(projectId: string | null): Stage[] {
    const row = projectId ? this.db.get('SELECT stages FROM projects WHERE id = ?', projectId) : null
    return row ? JSON.parse(row.stages) : DEFAULT_STAGES
  }

  private task(row: Row): Task {
    return {
      id: row.id, projectId: row.project_id, parentId: row.parent_id, title: row.title, detail: row.detail, stage: row.stage, cat: row.cat,
      priority: row.priority, minutes: row.minutes, due: row.due, remindAt: row.remind_at, url: row.url, position: row.position,
      doneAt: row.done_at, createdAt: row.created_at, updatedAt: row.updated_at,
      subtasks: row.parent_id ? [] : this.db.all('SELECT * FROM tasks WHERE parent_id = ? ORDER BY position', row.id).map((sub) => this.task(sub)),
      attachments: this.attachments('tarefa', row.id)
    }
  }

  tasks(projectId?: string | null) {
    const rows = projectId
      ? this.db.all('SELECT * FROM tasks WHERE project_id = ? AND parent_id IS NULL ORDER BY position', projectId)
      : this.db.all('SELECT t.* FROM tasks t LEFT JOIN projects p ON p.id = t.project_id WHERE t.parent_id IS NULL AND COALESCE(p.archived, 0) = 0 ORDER BY t.position')
    return rows.map((row) => this.task(row))
  }

  getTask(id: string) {
    const row = this.db.get('SELECT * FROM tasks WHERE id = ?', id)
    return row ? this.task(row) : null
  }

  saveTask(input: TaskInput): Task {
    const now = Date.now()
    const current = input.id ? this.db.get('SELECT * FROM tasks WHERE id = ?', input.id) : undefined
    if (input.id && !current) throw new Error('A tarefa não existe mais.')
    if ((!current || input.title !== undefined) && !input.title?.trim()) throw new Error('Informe o título da tarefa.')
    const parent = input.parentId ? this.db.get('SELECT project_id FROM tasks WHERE id = ?', input.parentId) : undefined
    const projectId = parent ? parent.project_id : input.projectId !== undefined ? input.projectId : (current?.project_id ?? null)
    const stages = this.stages(projectId)
    const wanted = input.stage ?? current?.stage
    const stage = stages.find((s) => s.id === wanted) ?? stages.find((s) => s.cat === (current?.cat ?? 'inicio')) ?? stages[0]
    const id = current?.id ?? randomUUID()
    const value = (key: keyof TaskInput, column: string, fallback: any) => (input[key] !== undefined ? input[key] : (current?.[column] ?? fallback))
    const remindAt = value('remindAt', 'remind_at', null)
    this.db.tx(() => {
      const last = this.db.get('SELECT max(position) AS p FROM tasks WHERE project_id IS ? AND stage = ?', projectId, stage.id) as Row
      const position = current && current.stage === stage.id ? current.position : (last.p ?? 0) + 1
      const doneAt = stage.cat === 'fim' ? (current?.done_at ?? now) : null
      const reminded = current && remindAt === current.remind_at ? current.reminded : 0
      this.db.run(
        `INSERT INTO tasks(id, project_id, parent_id, title, detail, stage, cat, priority, minutes, due, remind_at, reminded, url, position, done_at, created_at, updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET project_id = excluded.project_id, title = excluded.title, detail = excluded.detail, stage = excluded.stage,
         cat = excluded.cat, priority = excluded.priority, minutes = excluded.minutes, due = excluded.due, remind_at = excluded.remind_at,
         reminded = excluded.reminded, url = excluded.url, position = excluded.position, done_at = excluded.done_at, updated_at = excluded.updated_at`,
        id, projectId, input.parentId ?? current?.parent_id ?? null, String(value('title', 'title', '')).trim(), value('detail', 'detail', ''), stage.id, stage.cat,
        value('priority', 'priority', 0), value('minutes', 'minutes', null), value('due', 'due', null) || null, remindAt, reminded, value('url', 'url', null) || null,
        position, doneAt, current?.created_at ?? now, now
      )
      if (current && current.project_id !== projectId)
        for (const sub of this.db.all('SELECT id FROM tasks WHERE parent_id = ?', id)) this.saveTask({ id: sub.id, projectId })
      this.indexTask(id)
      this.touch(projectId)
    })
    return this.getTask(id)!
  }

  private indexTask(id: string) {
    const row = this.db.get('SELECT * FROM tasks WHERE id = ?', id)!
    this.db.putDoc('tarefa', id, row.project_id, row.title, [row.url, row.due].filter(Boolean).join(' '), row.detail)
  }

  moveTask(id: string, stage: string, beforeId: string | null) {
    const row = this.db.get('SELECT * FROM tasks WHERE id = ?', id)
    if (!row) throw new Error('A tarefa não existe mais.')
    const stages = this.stages(row.project_id)
    const target = stages.find((s) => s.id === stage) ?? stages.find((s) => s.cat === stage)
    if (!target) throw new Error('Este projeto não tem uma etapa equivalente.')
    this.db.tx(() => {
      const siblings = this.db.all('SELECT id FROM tasks WHERE project_id IS ? AND stage = ? AND parent_id IS ? AND id <> ? ORDER BY position', row.project_id, target.id, row.parent_id, id).map((r) => r.id)
      const index = beforeId ? siblings.indexOf(beforeId) : -1
      siblings.splice(index < 0 ? siblings.length : index, 0, id)
      siblings.forEach((item, i) => this.db.run('UPDATE tasks SET position = ? WHERE id = ?', i + 1, item))
      this.db.run('UPDATE tasks SET stage = ?, cat = ?, done_at = ?, updated_at = ? WHERE id = ?', target.id, target.cat, target.cat === 'fim' ? (row.done_at ?? Date.now()) : null, Date.now(), id)
      this.touch(row.project_id)
    })
    return this.getTask(id)!
  }

  deleteTask(id: string) {
    const files = this.db.tx(() => {
      const ids = [id, ...this.db.all('SELECT id FROM tasks WHERE parent_id = ?', id).map((row) => row.id as string)]
      const out: string[] = []
      for (const item of ids) {
        this.db.run("DELETE FROM links WHERE (src_type = 'tarefa' AND src_id = ?) OR (dst_type = 'tarefa' AND dst_id = ?)", item, item)
        this.db.dropDoc('tarefa', item)
        out.push(...this.dropAttachments('tarefa', item))
      }
      this.db.run('DELETE FROM tasks WHERE id = ?', id)
      return out
    })
    this.unlink(files)
  }

  dueReminders(now = Date.now()) {
    const rows = this.db.all("SELECT * FROM tasks WHERE remind_at IS NOT NULL AND remind_at <= ? AND reminded = 0 AND cat <> 'fim'", now)
    for (const row of rows) this.db.run('UPDATE tasks SET reminded = 1 WHERE id = ?', row.id)
    return rows.map((row) => this.task(row))
  }

  suggestions(minutes: number | null = null): Suggestion[] {
    const today = localDay()
    const week = localDay(Date.now(), 7)
    const projects = this.projects()
    const scored: { score: number; value: Suggestion }[] = []
    for (const project of projects) {
      const idle = Math.floor((Date.now() - project.updatedAt) / 86400000)
      let best: { score: number; value: Suggestion } | null = null
      for (const task of this.tasks(project.id)) {
        if (task.cat === 'fim' || (minutes && task.minutes && task.minutes > minutes)) continue
        const reasons: string[] = []
        let score = project.importance * 6 + task.priority * 12 + Math.min(idle, 14)
        if (task.due && task.due < today) (score += 100), reasons.push('Prazo vencido')
        else if (task.due === today) (score += 85), reasons.push('Prazo hoje')
        else if (task.due === localDay(Date.now(), 1)) (score += 70), reasons.push('Prazo amanhã')
        else if (task.due && task.due <= week) (score += 35), reasons.push(`Prazo em ${task.due.slice(8)}/${task.due.slice(5, 7)}`)
        if (task.priority >= 3) reasons.push('Alta importância')
        if (minutes && task.minutes) (score += 15), reasons.push(`Cabe em ${minutes} min`)
        if (task.cat === 'meio') (score += 10), reasons.push('Já em andamento')
        if (!reasons.length) reasons.push(idle > 2 ? `Sem movimento há ${idle} dias` : 'Próxima tarefa aberta')
        if (!best || score > best.score)
          best = { score, value: { projectId: project.id, projectName: project.name, taskId: task.id, taskTitle: task.title, reason: reasons.slice(0, 2).join(' · ') } }
      }
      if (!best && idle >= 3)
        best = { score: idle, value: { projectId: project.id, projectName: project.name, taskId: null, taskTitle: null, reason: `Sem registro há ${idle} dias` } }
      if (best) scored.push(best)
    }
    return scored.sort((a, b) => b.score - a.score).slice(0, 6).map((item) => item.value)
  }

  search(query: SearchQuery): SearchHit[] {
    const terms = query.text.normalize('NFC').match(/[\p{L}\p{N}_]+/gu)?.slice(0, 12) ?? []
    const where: string[] = []
    const params: any[] = []
    if (terms.length) {
      where.push('fts MATCH ?')
      params.push(terms.map((term) => `"${term}"*`).join(' '))
    }
    if (query.kinds?.length) {
      const clauses: string[] = []
      const noteTypes = query.kinds.filter((kind) => ['nota', 'decisao', 'diario', 'ideia'].includes(kind))
      if (noteTypes.length) clauses.push(`n.type IN (${noteTypes.map((t) => `'${t}'`).join(',')})`)
      const github = query.kinds.filter((kind) => ['commit', 'issue', 'release'].includes(kind))
      if (github.length) clauses.push(`g.kind IN (${github.map((t) => `'${t}'`).join(',')})`)
      if (query.kinds.includes('arquivo')) clauses.push("d.kind IN ('arquivo', 'referencia')")
      for (const kind of ['tarefa', 'projeto', 'anexo'] as const) if (query.kinds.includes(kind)) clauses.push(`d.kind = '${kind}'`)
      where.push(`(${clauses.join(' OR ') || '0'})`)
    }
    if (query.projectId) {
      where.push('d.project_id = ?')
      params.push(query.projectId)
    }
    if (query.due) {
      const today = localDay()
      where.push("t.due IS NOT NULL AND t.cat <> 'fim'")
      if (query.due === 'vencidas') where.push('t.due < ?'), params.push(today)
      if (query.due === 'hoje') where.push('t.due = ?'), params.push(today)
      if (query.due === 'semana') where.push('t.due BETWEEN ? AND ?'), params.push(today, localDay(Date.now(), 7))
    }
    if (query.progress) {
      where.push('t.cat = ?')
      params.push(query.progress)
    }
    if (!where.length) return []
    const rank = terms.length
      ? "ORDER BY bm25(fts, 8.0, 3.0, 1.0) * CASE d.kind WHEN 'nota' THEN 1.6 WHEN 'projeto' THEN 1.8 WHEN 'tarefa' THEN 1.4 ELSE 1 END"
      : 'ORDER BY t.due IS NULL, t.due, COALESCE(n.updated_at, t.updated_at, a.created_at, 0) DESC'
    const snippet = terms.length ? "snippet(fts, -1, char(2), char(3), '…', 18)" : 'substr(fts.body, 1, 160)'
    const rows = this.db.all(
      `SELECT d.kind, d.ref, d.project_id, fts.title, fts.path, ${snippet} AS snippet, n.type AS note_type, g.kind AS gh_kind, g.url AS gh_url,
        t.due, t.cat, p.name AS project_name, p.folder, f.rel, f.mtime, f.size, a.owner_type, a.owner_id
       FROM fts JOIN docs d ON d.id = fts.rowid
       LEFT JOIN notes n ON d.kind = 'nota' AND n.id = d.ref
       LEFT JOIN tasks t ON d.kind = 'tarefa' AND t.id = d.ref
       LEFT JOIN github_items g ON d.kind = 'github' AND g.id = d.ref
       LEFT JOIN files f ON d.kind = 'arquivo' AND f.id = CAST(d.ref AS INTEGER)
       LEFT JOIN attachments a ON d.kind = 'anexo' AND a.id = d.ref
       LEFT JOIN projects p ON p.id = d.project_id
       WHERE ${where.join(' AND ')} ${rank} LIMIT ?`,
      ...params, Math.min(query.limit ?? 60, 200)
    )
    const seen = new Set<string>()
    return rows.flatMap((row): SearchHit[] => {
      const base = { title: row.title, path: row.path, snippet: row.snippet ?? '', projectId: row.project_id, projectName: row.project_name, state: 'ok' as const, extra: null }
      if (row.kind === 'arquivo' || row.kind === 'referencia') {
        const handle = row.kind === 'arquivo' ? `f:${row.ref}` : `r:${row.ref}`
        const { path } = this.locate(handle)
        if (seen.has(path)) return []
        seen.add(path)
        let state: SearchHit['state'] = 'ok'
        try {
          const info = statSync(path)
          if (row.kind === 'arquivo' && (Math.floor(info.mtimeMs) !== row.mtime || info.size !== row.size)) state = 'desatualizado'
        } catch {
          state = 'indisponivel'
        }
        return [{ ...base, kind: 'arquivo', ref: handle, path, state }]
      }
      if (row.kind === 'nota') return [{ ...base, kind: row.note_type, ref: row.ref }]
      if (row.kind === 'github') return [{ ...base, kind: row.gh_kind, ref: row.ref, extra: row.gh_url }]
      if (row.kind === 'tarefa') return [{ ...base, kind: 'tarefa', ref: row.ref, extra: row.due }]
      if (row.kind === 'anexo') return [{ ...base, kind: 'anexo', ref: row.ref, extra: row.owner_id ? `${row.owner_type}:${row.owner_id}` : null }]
      return [{ ...base, kind: 'projeto', ref: row.ref }]
    })
  }

  graph(expanded: string[]): { nodes: GraphNode[]; edges: GraphEdge[] } {
    const nodes = new Map<string, GraphNode>()
    const edges = new Map<string, GraphEdge>()
    const add = (type: EntityType, ref: string) => {
      const id = `${type}:${ref}`
      if (nodes.has(id)) return id
      const entity = this.entity(type, ref)
      if (!entity) return null
      nodes.set(id, { id, type, ref, title: entity.title, sub: entity.sub, projectId: entity.projectId })
      return id
    }
    for (const id of expanded.slice(0, 60)) {
      const [type, ref] = [id.slice(0, id.indexOf(':')) as EntityType, id.slice(id.indexOf(':') + 1)]
      if (!add(type, ref)) continue
      if (type === 'projeto') {
        for (const note of this.db.all('SELECT id FROM notes WHERE project_id = ? ORDER BY updated_at DESC LIMIT 40', ref)) {
          const child = add('nota', note.id)!
          edges.set(`p:${note.id}`, { id: `p:${note.id}`, from: child, to: id, relation: 'pertence a', structural: true })
        }
        for (const child of this.db.all('SELECT id FROM projects WHERE parent_id = ?', ref)) {
          const node = add('projeto', child.id)!
          edges.set(`p:${child.id}`, { id: `p:${child.id}`, from: node, to: id, relation: 'faz parte de', structural: true })
        }
      }
      for (const link of this.db.all('SELECT * FROM links WHERE (src_type = ? AND src_id = ?) OR (dst_type = ? AND dst_id = ?)', type, ref, type, ref)) {
        const from = add(link.src_type, link.src_id)
        const to = add(link.dst_type, link.dst_id)
        if (from && to) edges.set(link.id, { id: link.id, from, to, relation: link.relation, structural: false })
      }
    }
    for (const link of this.db.all('SELECT * FROM links')) {
      const [from, to] = [`${link.src_type}:${link.src_id}`, `${link.dst_type}:${link.dst_id}`]
      if (nodes.has(from) && nodes.has(to)) edges.set(link.id, { id: link.id, from, to, relation: link.relation, structural: false })
    }
    return { nodes: [...nodes.values()], edges: [...edges.values()] }
  }

  entities(text: string, projectId: string | null) {
    const like = `%${text.trim()}%`
    const notes = this.db.all("SELECT id, title, type AS sub FROM notes WHERE title LIKE ? ORDER BY project_id IS ? DESC, updated_at DESC LIMIT 12", like, projectId)
    const tasks = this.db.all('SELECT id, title, cat AS sub FROM tasks WHERE title LIKE ? ORDER BY project_id IS ? DESC, updated_at DESC LIMIT 12', like, projectId)
    const projects = this.db.all('SELECT id, name AS title, space AS sub FROM projects WHERE name LIKE ? ORDER BY updated_at DESC LIMIT 12', like)
    const files = this.db.all('SELECT f.id, f.rel, p.name AS sub FROM files f JOIN projects p ON p.id = f.project_id WHERE f.rel LIKE ? ORDER BY f.project_id IS ? DESC, f.mtime DESC LIMIT 20', like, projectId)
    return [
      ...files.map((row) => ({ type: 'arquivo' as const, ref: `f:${row.id}`, title: basename(row.rel), sub: `${row.sub} · ${row.rel}` })),
      ...notes.map((row) => ({ type: 'nota' as const, ref: row.id as string, title: row.title as string, sub: row.sub as string })),
      ...tasks.map((row) => ({ type: 'tarefa' as const, ref: row.id as string, title: row.title as string, sub: row.sub as string })),
      ...projects.map((row) => ({ type: 'projeto' as const, ref: row.id as string, title: row.title as string, sub: row.sub as string }))
    ]
  }

  setRepo(id: string, repo: string | null) {
    this.db.run('UPDATE projects SET repo = ? WHERE id = ?', repo ? (repoName(repo) ?? repo) : null, id)
    this.indexProject(id)
  }

  rebuildIndex() {
    this.db.tx(() => {
      this.db.raw.exec("DELETE FROM fts; DELETE FROM docs; DELETE FROM files WHERE tags = '[]'; UPDATE files SET mtime = 0, extracted = 0;")
      for (const row of this.db.all('SELECT id FROM projects')) this.indexProject(row.id)
      for (const row of this.db.all('SELECT * FROM notes')) this.db.putDoc('nota', row.id, row.project_id, row.title, row.day ?? '', row.text)
      for (const row of this.db.all('SELECT id FROM tasks')) this.indexTask(row.id)
      for (const row of this.db.all('SELECT id FROM attachments')) this.indexAttachment(row.id)
      for (const row of this.db.all('SELECT * FROM file_refs')) this.db.putDoc('referencia', row.id, row.project_id, basename(row.path), row.rel ?? row.path, '')
      for (const row of this.db.all('SELECT * FROM files'))
        this.db.putDoc('arquivo', String(row.id), row.project_id, basename(row.rel), row.rel, JSON.parse(row.tags).join(' '))
      for (const row of this.db.all('SELECT * FROM github_items')) this.db.putDoc('github', row.id, row.project_id, row.title, `${row.number} ${row.author}`, row.body)
    })
  }
}
