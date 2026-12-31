import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { build as buildServer } from 'tsdown'
import { build as buildPage } from 'vite'

const dist = 'dist'
mkdirSync(dist, { recursive: true })
const staging = mkdtempSync(join(dist, '.build-'))

function replaceFile(source, target) {
  if (existsSync(target) && readFileSync(source).equals(readFileSync(target)))
    return
  renameSync(source, target)
}

try {
  await buildPage({
    build: { outDir: staging, emptyOutDir: false },
  })
  await buildServer({
    config: false,
    entry: { index: 'src/server/index.ts' },
    tsconfig: 'tsconfig.server.json',
    outDir: join(staging, 'server'),
    platform: 'node',
    target: 'es2023',
    format: 'esm',
    fixedExtension: false,
    dts: false,
    failOnWarn: true,
    outputOptions: { codeSplitting: false },
  })

  // Keep content-hashed assets available to readers of the previous HTML.
  mkdirSync(join(dist, 'assets'), { recursive: true })
  mkdirSync(join(dist, 'server'), { recursive: true })
  for (const file of readdirSync(join(staging, 'assets')))
    replaceFile(join(staging, 'assets', file), join(dist, 'assets', file))
  replaceFile(join(staging, 'server/index.js'), join(dist, 'server/index.js'))
  replaceFile(join(staging, 'index.html'), join(dist, 'index.html'))
}
finally {
  rmSync(staging, { recursive: true, force: true })
}
