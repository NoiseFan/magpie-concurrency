import type { TsdownPlugin } from 'tsdown'
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import process from 'node:process'
import vue from 'unplugin-vue/rolldown'
import pkg from '../package.json' with { type: 'json' }

const outDir = `dist/.build-${process.pid}`
const cleanup = () => rmSync(outDir, { recursive: true, force: true })

async function publish() {
  // Concurrent builds must not truncate files still used by the previous page.
  for (const dir of ['assets', 'boot', 'server']) {
    mkdirSync(`dist/${dir}`, { recursive: true })
    for (const file of readdirSync(`${outDir}/${dir}`))
      renameSync(`${outDir}/${dir}/${file}`, `dist/${dir}/${file}`)
  }
  renameSync(`${outDir}/index.html`, 'dist/index.html')
  cleanup()

  if (process.env.MAGPIE_PREVIEW === '1') {
    const { default: start }: typeof import('../src/server/index.js') = await import(`../${pkg.main}`)
    await start(undefined, { port: 5173 })
    process.stdout.write('http://127.0.0.1:5173\n')
  }
}

export const magpiePage: TsdownPlugin[] = [
  vue({ isProduction: true }),
  {
    name: 'magpie-page',
    tsdownConfig() {
      process.once('exit', cleanup)
      return {
        outDir,
        failOnWarn: true,
        hooks: { 'build:done': publish },
      }
    },
    outputOptions(options) {
      options.entryFileNames = ({ name }) => name === 'main'
        ? 'assets/dashboard-[hash].js'
        : '[name].js'
    },
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const files = Object.keys(bundle)
        const js = files.find(file => file.startsWith('assets/') && file.endsWith('.js'))
        const css = files.find(file => file.endsWith('.css'))
        if (!js || !css)
          throw new Error('Missing dashboard JavaScript or CSS')

        const source = readFileSync('index.html', 'utf8')
          .replace('DASHBOARD_JS', `./${js}`)
          .replace('DASHBOARD_CSS', `./${css}`)
        this.emitFile({ type: 'asset', fileName: 'index.html', source })
      },
    },
  },
]
