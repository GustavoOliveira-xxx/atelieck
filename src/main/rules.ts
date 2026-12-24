import { basename, extname, relative, isAbsolute, sep } from 'node:path'

const IGNORED_DIRS = new Set([
  'node_modules', '.git', '.svn', '.hg', 'dist', 'build', 'out', 'target', 'bin', 'obj', '.next', '.nuxt', '.venv', 'venv',
  '__pycache__', '.idea', '.vs', '.gradle', '.cache', 'coverage', 'vendor', '$recycle.bin', 'system volume information'
])

const SECRET = [
  /^\.env(\..+)?$/i, /\.(pem|key|pfx|p12|kdbx?|keystore|jks|ppk|asc|gpg)$/i, /^id_(rsa|dsa|ecdsa|ed25519)/i,
  /^\.(npmrc|pypirc|netrc|git-credentials|htpasswd)$/i, /^(credentials?|secrets?|service[-_]?account)(\..+)?$/i,
  /(^|[-_. ])(senhas?|passwords?|client_secret|tokens?|credenciais)([-_. ].*)?\.(txt|json|ya?ml|csv|md|ini|toml|docx?|xlsx?|pdf)$/i
]

const TEXT = new Set(
  ('txt md markdown mdx rst log csv tsv json jsonc yaml yml toml ini cfg conf xml html htm css scss sass less js mjs cjs jsx ts tsx ' +
    'vue svelte astro py ipynb rb php java kt kts scala go rs c h cc cpp hpp cs fs vb swift dart lua r jl pl sh bash zsh ps1 psm1 bat cmd ' +
    'sql graphql gql proto tex bib gradle cmake dockerfile makefile gitignore editorconfig prisma sol asm tf hcl')
    .split(' ')
)

const IMAGES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  bmp: 'image/bmp', avif: 'image/avif', ico: 'image/x-icon'
}

export const TEXT_LIMIT = 2 * 1024 * 1024
export const PDF_LIMIT = 80 * 1024 * 1024

export function extension(path: string) {
  const name = basename(path).toLowerCase()
  return extname(name).slice(1) || name.replace(/^\./, '')
}

export function isSecret(path: string) {
  return path.split(/[\\/]/).some((part) => SECRET.some((rule) => rule.test(part)) || /^\.(ssh|aws|gnupg|azure)$/i.test(part))
}

export function isIgnoredDir(name: string) {
  return IGNORED_DIRS.has(name.toLowerCase())
}

export function fileKind(path: string): 'imagem' | 'pdf' | 'texto' | 'html' | 'outro' {
  const ext = extension(path)
  if (IMAGES[ext]) return 'imagem'
  if (ext === 'pdf') return 'pdf'
  if (ext === 'html' || ext === 'htm') return 'html'
  if (TEXT.has(ext)) return 'texto'
  return 'outro'
}

export function imageMime(path: string) {
  return IMAGES[extension(path)] ?? null
}

export function normalizeRule(rule: string) {
  return rule.trim().replaceAll('\\', '/').replace(/^\.?\/+|\/+$/g, '')
}

function matcher(rule: string) {
  const clean = normalizeRule(rule).toLowerCase()
  if (!clean) return () => false
  if (!clean.includes('*')) {
    if (clean.includes('/')) return (rel: string) => rel === clean || rel.startsWith(clean + '/')
    return (rel: string) => rel.split('/').includes(clean)
  }
  const source = clean
    .replace(/[.+^${}()|[\]\\?]/g, '\\$&')
    .replaceAll('**', '\u0000')
    .replaceAll('*', '[^/]*')
    .replaceAll('\u0000', '.*')
  const regex = new RegExp(clean.includes('/') ? `^${source}(/|$)` : `(^|/)${source}(/|$)`)
  return (rel: string) => regex.test(rel)
}

export function exclusion(rules: string[]) {
  const tests = rules.map(matcher)
  return (rel: string) => {
    const path = rel.replaceAll('\\', '/').toLowerCase()
    return tests.some((test) => test(path))
  }
}

export function inside(root: string, target: string) {
  const rel = relative(root, target)
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep))
}

export function toRel(root: string, target: string) {
  return relative(root, target).replaceAll('\\', '/')
}
