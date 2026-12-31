import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { defineConfig } from 'tsdown'
import vue from 'unplugin-vue/rolldown'
import pkg from './package.json' with { type: 'json' }

mkdirSync('dist', { recursive: true })
const outDir = mkdtempSync('dist/.build-')
const cleanup = () => rmSync(outDir, { recursive: true, force: true })
process.once('exit', cleanup)

let completed = 0
async function publish() {
  // tsdown runs both configs in parallel. Publish only after both succeed.
  if (++completed !== 2)
    return

  const assets = readdirSync(join(outDir, 'assets'))
  const js = assets.find(file => file.endsWith('.js'))
  const css = assets.find(file => file.endsWith('.css'))
  if (!js || !css)
    throw new Error('Missing dashboard JavaScript or CSS')

  const html = readFileSync('index.html', 'utf8')
    .replace('DASHBOARD_CSS', `./assets/${css}`)
    .replace('DASHBOARD_JS', `./assets/${js}`)
  writeFileSync(join(outDir, 'index.html'), html)

  // Keep old hashes readable and switch HTML last.
  for (const dir of ['assets', 'boot', 'server']) {
    mkdirSync(join('dist', dir), { recursive: true })
    for (const file of readdirSync(join(outDir, dir)))
      renameSync(join(outDir, dir, file), join('dist', dir, file))
  }
  renameSync(join(outDir, 'index.html'), 'dist/index.html')

  cleanup()
  if (process.env.MAGPIE_PREVIEW === '1') {
    const { default: start }: typeof import('./src/server/index.js') = await import(pkg.main)
    await start(undefined, { port: 5173 })
    console.log('http://127.0.0.1:5173')
  }
}

const shared = {
  outDir,
  failOnWarn: true,
  hooks: { 'build:done': publish },
}

export default defineConfig([
  {
    ...shared,
    entry: { 'server/index': 'src/server/index.ts' },
    tsconfig: 'tsconfig.server.json',
    target: 'es2023',
    fixedExtension: false,
    outputOptions: { codeSplitting: false },
  },
  {
    ...shared,
    entry: { dashboard: 'src/main.ts' },
    platform: 'browser',
    target: [
      'chrome111',
      'edge111',
      'firefox114',
      'safari16.4',
      'ios16.4',
    ],
    minify: true,
    css: { splitting: true, minify: true },
    plugins: [
      vue({ isProduction: true }),
    ],
    outputOptions: { codeSplitting: false, entryFileNames: 'assets/[name]-[hash].js' },
    copy: 'src/boot',
  },
])
