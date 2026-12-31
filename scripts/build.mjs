import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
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
  cpSync('src/boot', join(staging, 'boot'), { recursive: true })

  // Keep content-hashed assets available to readers of the previous HTML.
  for (const dir of ['assets', 'boot']) {
    mkdirSync(join(dist, dir), { recursive: true })
    for (const file of readdirSync(join(staging, dir)))
      replaceFile(join(staging, dir, file), join(dist, dir, file))
  }
  mkdirSync(join(dist, 'server'), { recursive: true })
  replaceFile(join(staging, 'server/index.js'), join(dist, 'server/index.js'))
  replaceFile(join(staging, 'index.html'), join(dist, 'index.html'))
}
finally {
  rmSync(staging, { recursive: true, force: true })
}
