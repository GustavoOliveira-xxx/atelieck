import { execFile } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { isIgnoredDir } from './rules'

export function git(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=', ...args],
      { cwd, windowsHide: true, timeout: 15000, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' } },
      (error, stdout) => resolve(error ? null : stdout.trim())
    )
  })
}

export function isFolder(path: string | null | undefined): path is string {
  try {
    return !!path && statSync(path).isDirectory()
  } catch {
    return false
  }
}

export function folderIdentity(path: string) {
  try {
    const info = statSync(path, { bigint: true })
    return `${info.dev}:${info.ino}:${info.birthtimeMs}`
  } catch {
    return null
  }
}

export function repoName(remote: string | null) {
  const match = remote?.match(/github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i)
  return match ? match[1] : null
}

export async function gitIdentity(path: string) {
  if (!existsSync(join(path, '.git'))) return { gitRoot: null, repo: null }
  const [roots, remote] = await Promise.all([
    git(path, ['rev-list', '--max-parents=0', 'HEAD']),
    git(path, ['config', '--get', 'remote.origin.url'])
  ])
  return { gitRoot: roots?.split('\n').sort()[0] || null, repo: repoName(remote) }
}

const MARKERS: [RegExp, string][] = [
  [/^\.git$/, 'Git'], [/^package\.json$/, 'Node'], [/^(pyproject\.toml|requirements\.txt|setup\.py)$/, 'Python'],
  [/^(pom\.xml|build\.gradle(\.kts)?)$/, 'Java'], [/\.(sln|csproj)$/, '.NET'], [/^Cargo\.toml$/, 'Rust'], [/^go\.mod$/, 'Go'],
  [/^composer\.json$/, 'PHP'], [/^pubspec\.yaml$/, 'Flutter'], [/^index\.html?$/, 'HTML'], [/^readme(\.\w+)?$/i, 'Leia-me'],
  [/\.(docx?|pdf|tex)$/i, 'Documentos']
]

export function markers(path: string) {
  try {
    const names = readdirSync(path)
    return MARKERS.filter(([rule]) => names.some((name) => rule.test(name))).map(([, label]) => label)
  } catch {
    return []
  }
}

export function childFolders(path: string) {
  return readdirSync(path, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && !isIgnoredDir(entry.name))
    .map((entry) => join(path, entry.name))
}
