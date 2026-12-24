import { build } from 'esbuild'
import { cpSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const at = (...parts) => join(root, ...parts)
rmSync(at('dist'), { recursive: true, force: true })
mkdirSync(at('dist/renderer'), { recursive: true })

const node = { bundle: true, platform: 'node', format: 'cjs', target: 'node24', external: ['electron', '@napi-rs/canvas'], minify: true, legalComments: 'none', logLevel: 'warning' }
await Promise.all([
  build({ ...node, entryPoints: { index: at('src/main/index.ts'), indexer: at('src/main/indexer.ts') }, outdir: at('dist/main'), outExtension: { '.js': '.cjs' }, logOverride: { 'empty-import-meta': 'silent' } }),
  build({ ...node, entryPoints: [at('src/preload/index.ts')], outfile: at('dist/preload/index.cjs') }),
  build({
    entryPoints: { app: at('src/renderer/app.tsx') }, outdir: at('dist/renderer'), bundle: true, splitting: true, format: 'esm', target: 'chrome140', jsx: 'automatic', minify: true,
    legalComments: 'none', logLevel: 'warning', loader: { '.woff': 'empty', '.woff2': 'file' }, define: { 'process.env.NODE_ENV': '"production"' }
  }),
  build({ entryPoints: { 'pdf.worker': 'pdfjs-dist/build/pdf.worker.mjs' }, outdir: at('dist/renderer'), bundle: true, format: 'esm', target: 'chrome140', minify: true, legalComments: 'none', logLevel: 'warning' })
])
cpSync(at('src/renderer/index.html'), at('dist/renderer/index.html'))
cpSync(at('assets/marca'), at('dist/renderer/marca'), { recursive: true })
cpSync(at('assets/personagem/warlocks.glb'), at('dist/renderer/modelos/warlocks.glb'))
