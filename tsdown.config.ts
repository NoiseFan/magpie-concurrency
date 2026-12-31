import type { RolldownChunk, TsdownHooks, UserConfig } from 'tsdown'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { env } from 'node:process'
import { defineConfig } from 'tsdown'
import vue from 'unplugin-vue/rolldown'

const dist = 'dist'

function publish(chunks: RolldownChunk[]) {
  const page = chunks.find(file => file.type === 'chunk' && file.isEntry && file.name === 'dashboard')
  const style = chunks.find(file => file.type === 'asset' && file.fileName === 'style.css')
  if (!page || style?.type !== 'asset')
    throw new Error('Missing dashboard JavaScript or CSS')

  const cssHash = createHash('sha256').update(style.source).digest('hex').slice(0, 16)
  const cssPath = `assets/dashboard-${cssHash}.css`
  const html = readFileSync('index.html', 'utf8')
    .replace('DASHBOARD_CSS', `./${cssPath}`)
    .replace('DASHBOARD_JS', `./${page.fileName}`)

  const files: [name: string, content: string | Uint8Array][] = chunks.map(file => [
    file === style
      ? cssPath
      : file.fileName,
    file.type === 'chunk'
      ? file.code
      : file.source,
  ])
  for (const file of readdirSync('src/boot')) {
    files.push([
      join('boot', file),
      readFileSync(join('src/boot', file)),
    ])
  }
  files.push(['index.html', html])

  mkdirSync(dist, { recursive: true })
  const staging = mkdtempSync(join(dist, '.build-'))
  try {
    for (const [file, content] of files) {
      const source = join(staging, file)
      mkdirSync(dirname(source), { recursive: true })
      writeFileSync(source, content)
    }

    // Publish HTML last and keep hashed assets referenced by earlier pages.
    for (const [file] of files) {
      const source = join(staging, file)
      const target = join(dist, file)
      if (existsSync(target) && readFileSync(source).equals(readFileSync(target)))
        continue
      mkdirSync(dirname(target), { recursive: true })
      renameSync(source, target)
    }
  }
  finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

export default defineConfig((): UserConfig[] => {
  const builds: RolldownChunk[][] = []
  const publishWhenReady: TsdownHooks['build:done'] = async ({ chunks }) => {
    builds.push(chunks)
    if (builds.length === 2) {
      publish(builds.flat())
      if (env.MAGPIE_PREVIEW === '1') {
        const { default: start } = await import('./dist/server/index.js')
        await start(undefined, { port: 5173 })
        console.log('http://127.0.0.1:5173')
      }
    }
  }
  const shared = {
    outDir: dist,
    format: 'esm',
    clean: false,
    write: false,
    fixedExtension: false,
    dts: false,
    failOnWarn: true,
    outputOptions: { codeSplitting: false },
    hooks: { 'build:done': publishWhenReady },
  } satisfies UserConfig

  return [
    {
      ...shared,
      entry: { 'server/index': 'src/server/index.ts' },
      tsconfig: 'tsconfig.server.json',
      platform: 'node',
      target: 'es2023',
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
      css: { minify: true },
      plugins: [
        vue({ isProduction: true }),
      ],
      outputOptions: { ...shared.outputOptions, entryFileNames: 'assets/[name]-[hash].js' },
    },
  ]
})
