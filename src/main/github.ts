import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { net, safeStorage } from 'electron'
import type { GitCommit, GithubItem } from '../shared/types'
import { git, isFolder } from './identity'
import type { Store } from './store'

const API = 'https://api.github.com'

export async function localHistory(folder: string | null): Promise<{ commits: GitCommit[]; branch: string | null; pending: number } | null> {
  if (!isFolder(folder)) return null
  const log = await git(folder, ['log', '-n', '60', '--pretty=format:%H%x1f%an%x1f%aI%x1f%s'])
  if (log === null) return null
  const [branch, status] = await Promise.all([git(folder, ['branch', '--show-current']), git(folder, ['status', '--porcelain'])])
  return {
    branch: branch || null,
    pending: status ? status.split('\n').filter(Boolean).length : 0,
    commits: log.split('\n').filter(Boolean).map((line) => {
      const [hash, author, date, subject] = line.split('\x1f')
      return { hash, author, date, subject }
    })
  }
}

export class Github {
  constructor(
    private store: Store,
    private dir: string
  ) {}

  private get file() {
    return join(this.dir, 'github.bin')
  }

  connected() {
    return existsSync(this.file)
  }

  private token() {
    if (!this.connected()) return null
    try {
      return safeStorage.decryptString(readFileSync(this.file))
    } catch {
      return null
    }
  }

  async connect(token: string) {
    const clean = token.trim()
    if (!safeStorage.isEncryptionAvailable()) throw new Error('O cofre do sistema não está disponível para guardar o token.')
    const user = await this.request('/user', clean)
    writeFileSync(this.file, safeStorage.encryptString(clean), { mode: 0o600 })
    return user.login as string
  }

  disconnect() {
    rmSync(this.file, { force: true })
  }

  private async request(path: string, token = this.token()): Promise<any> {
    let response: Response
    try {
      response = await net.fetch(API + path, {
        method: 'GET',
        credentials: 'omit',
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'Atelie-CK',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        }
      })
    } catch {
      throw new Error('Sem conexão com o GitHub. Os dados já importados continuam disponíveis.')
    }
    if (response.status === 401) throw new Error('O GitHub recusou o token.')
    if (response.status === 403 || response.status === 429) throw new Error('O GitHub limitou as consultas. Tente mais tarde ou conecte um token de leitura.')
    if (response.status === 404) throw new Error('Repositório ou usuário não encontrado com este acesso.')
    if (!response.ok) throw new Error(`O GitHub respondeu com o código ${response.status}.`)
    return response.json()
  }

  async repos(user: string) {
    const list: any[] = []
    for (let page = 1; page <= 5; page++) {
      const path = user.trim() ? `/users/${encodeURIComponent(user.trim())}/repos?sort=updated` : '/user/repos?sort=updated'
      if (!user.trim() && !this.connected()) throw new Error('Informe um usuário ou conecte um token de leitura.')
      const chunk = await this.request(`${path}&per_page=100&page=${page}`)
      list.push(...chunk)
      if (chunk.length < 100) break
    }
    const known = new Set(this.store.db.all('SELECT lower(repo) AS repo FROM projects WHERE repo IS NOT NULL').map((row) => row.repo))
    return list.map((repo) => ({
      name: repo.full_name as string, description: (repo.description ?? '') as string, private: !!repo.private, known: known.has(repo.full_name.toLowerCase())
    }))
  }

  importRepos(repos: { name: string; description: string }[]) {
    return repos.map((repo) => {
      const existing = this.store.db.get('SELECT id FROM projects WHERE lower(repo) = lower(?)', repo.name)
      if (existing) return existing.id as string
      return this.store.createProject({ name: repo.name.split('/')[1], repo: repo.name, description: repo.description }).id
    })
  }

  items(projectId: string): GithubItem[] {
    return this.store.db
      .all('SELECT id, kind, number, title, state, author, date, url FROM github_items WHERE project_id = ? ORDER BY date DESC LIMIT 300', projectId)
      .map((row) => ({ ...row }) as GithubItem)
  }

  async sync(projectId: string) {
    const project = this.store.getProject(projectId)
    if (!project?.repo) throw new Error('Vincule um repositório a este projeto.')
    if (!/^[\w.-]+\/[\w.-]+$/.test(project.repo)) throw new Error('Use o formato dono/repositório.')
    const base = `/repos/${project.repo}`
    const [commits, issues, releases] = await Promise.all([
      this.request(`${base}/commits?per_page=60`).catch((error) => {
        if (String(error).includes('409')) return []
        throw error
      }),
      this.request(`${base}/issues?state=all&per_page=80`),
      this.request(`${base}/releases?per_page=30`)
    ])
    const rows = [
      ...commits.map((c: any) => ['commit', c.sha.slice(0, 7), c.commit.message.split('\n')[0], c.commit.message, '', c.commit.author?.name ?? '', c.commit.author?.date ?? '', c.html_url]),
      ...issues.map((i: any) => ['issue', `#${i.number}`, i.title, i.body ?? '', i.pull_request ? `PR ${i.state}` : i.state, i.user?.login ?? '', i.updated_at, i.html_url]),
      ...releases.map((r: any) => ['release', r.tag_name, r.name || r.tag_name, r.body ?? '', r.draft ? 'rascunho' : r.prerelease ? 'prévia' : 'publicada', r.author?.login ?? '', r.published_at ?? r.created_at, r.html_url])
    ]
    const { db } = this.store
    db.tx(() => {
      for (const [kind, number, title, body, state, author, date, url] of rows) {
        const id = `${projectId}:${kind}:${number}`
        db.run(
          `INSERT INTO github_items VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title = excluded.title, body = excluded.body,
           state = excluded.state, author = excluded.author, date = excluded.date, url = excluded.url`,
          id, projectId, kind, number, title, body.slice(0, 20000), state, author, date, url
        )
        db.putDoc('github', id, projectId, title, `${number} ${author}`, body.slice(0, 20000))
      }
      db.run('UPDATE projects SET synced_at = ? WHERE id = ?', Date.now(), projectId)
    })
    return this.items(projectId)
  }
}
