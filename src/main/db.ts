import { DatabaseSync, type SQLInputValue } from 'node:sqlite'

export type Row = Record<string, any>

const migrations = [
  `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, space TEXT NOT NULL DEFAULT 'pessoal',
    description TEXT NOT NULL DEFAULT '', parent_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    tags TEXT NOT NULL DEFAULT '[]', cover TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0,
    folder TEXT, folder_identity TEXT, git_root TEXT, repo TEXT, url TEXT, last_url TEXT, last_title TEXT,
    mode TEXT NOT NULL DEFAULT 'completo', excluded TEXT NOT NULL DEFAULT '[]', stages TEXT NOT NULL,
    importance INTEGER NOT NULL DEFAULT 1, demo INTEGER NOT NULL DEFAULT 0, synced_at INTEGER,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE TABLE notes (
    id TEXT PRIMARY KEY, type TEXT NOT NULL, title TEXT NOT NULL, doc TEXT NOT NULL, text TEXT NOT NULL,
    project_id TEXT REFERENCES projects(id) ON DELETE CASCADE, day TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX notes_project ON notes(project_id, updated_at DESC);
  CREATE UNIQUE INDEX notes_day ON notes(project_id, day) WHERE type = 'diario';
  CREATE TABLE tasks (
    id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
    parent_id TEXT REFERENCES tasks(id) ON DELETE CASCADE, title TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '',
    stage TEXT NOT NULL, cat TEXT NOT NULL, priority INTEGER NOT NULL DEFAULT 0, minutes INTEGER, due TEXT,
    remind_at INTEGER, reminded INTEGER NOT NULL DEFAULT 0, url TEXT, position REAL NOT NULL DEFAULT 0,
    done_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX tasks_project ON tasks(project_id, stage, position);
  CREATE INDEX tasks_parent ON tasks(parent_id);
  CREATE TABLE file_refs (
    id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id) ON DELETE CASCADE, rel TEXT, path TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE links (
    id TEXT PRIMARY KEY, src_type TEXT NOT NULL, src_id TEXT NOT NULL, dst_type TEXT NOT NULL, dst_id TEXT NOT NULL,
    relation TEXT NOT NULL DEFAULT 'relacionado a', origin TEXT NOT NULL DEFAULT 'painel', created_at INTEGER NOT NULL,
    UNIQUE (src_type, src_id, dst_type, dst_id, origin)
  );
  CREATE INDEX links_dst ON links(dst_type, dst_id);
  CREATE TABLE attachments (
    id TEXT PRIMARY KEY, owner_type TEXT, owner_id TEXT, file TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL,
    tags TEXT NOT NULL DEFAULT '[]', source_url TEXT, created_at INTEGER NOT NULL
  );
  CREATE INDEX attachments_owner ON attachments(owner_type, owner_id);
  CREATE TABLE files (
    id INTEGER PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, rel TEXT NOT NULL,
    size INTEGER NOT NULL, mtime INTEGER NOT NULL, extracted INTEGER NOT NULL DEFAULT 0, tags TEXT NOT NULL DEFAULT '[]',
    UNIQUE (project_id, rel)
  );
  CREATE TABLE github_items (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, kind TEXT NOT NULL,
    number TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '',
    author TEXT NOT NULL DEFAULT '', date TEXT NOT NULL, url TEXT NOT NULL
  );
  CREATE INDEX github_project ON github_items(project_id, kind, date DESC);
  CREATE TABLE tabs (
    id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id) ON DELETE CASCADE, url TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL
  );
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE docs (
    id INTEGER PRIMARY KEY, kind TEXT NOT NULL, ref TEXT NOT NULL, project_id TEXT, UNIQUE (kind, ref)
  );
  CREATE INDEX docs_project ON docs(project_id);
  CREATE VIRTUAL TABLE fts USING fts5(title, path, body, tokenize = "unicode61 remove_diacritics 2", prefix = '2 3');
  `
]

export class Database {
  readonly raw: DatabaseSync
  private depth = 0

  constructor(path: string) {
    this.raw = new DatabaseSync(path)
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 8000;')
  }

  migrate() {
    const { user_version: version } = this.get('PRAGMA user_version') as Row
    if (version > migrations.length) throw new Error('Os dados foram criados por uma versão mais nova do Ateliê CK.')
    for (let i = version; i < migrations.length; i++) {
      this.tx(() => {
        this.raw.exec(migrations[i])
        this.raw.exec(`PRAGMA user_version = ${i + 1}`)
      })
    }
  }

  all<T = Row>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.raw.prepare(sql).all(...params) as T[]
  }

  get<T = Row>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.raw.prepare(sql).get(...params) as T | undefined
  }

  run(sql: string, ...params: SQLInputValue[]) {
    return this.raw.prepare(sql).run(...params)
  }

  tx<T>(fn: () => T): T {
    if (this.depth > 0) return fn()
    this.raw.exec('BEGIN IMMEDIATE')
    this.depth++
    try {
      const out = fn()
      this.raw.exec('COMMIT')
      return out
    } catch (error) {
      this.raw.exec('ROLLBACK')
      throw error
    } finally {
      this.depth--
    }
  }

  putDoc(kind: string, ref: string, projectId: string | null, title: string, path: string, body: string) {
    this.tx(() => {
      this.run(
        'INSERT INTO docs(kind, ref, project_id) VALUES(?,?,?) ON CONFLICT(kind, ref) DO UPDATE SET project_id = excluded.project_id',
        kind,
        ref,
        projectId
      )
      const { id } = this.get('SELECT id FROM docs WHERE kind = ? AND ref = ?', kind, ref) as { id: number }
      this.run('DELETE FROM fts WHERE rowid = ?', id)
      this.run('INSERT INTO fts(rowid, title, path, body) VALUES(?,?,?,?)', id, title, path, body)
    })
  }

  dropDoc(kind: string, ref: string) {
    this.tx(() => {
      this.run('DELETE FROM fts WHERE rowid IN (SELECT id FROM docs WHERE kind = ? AND ref = ?)', kind, ref)
      this.run('DELETE FROM docs WHERE kind = ? AND ref = ?', kind, ref)
    })
  }

  close() {
    this.raw.close()
  }
}
