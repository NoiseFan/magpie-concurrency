import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { execPath } from 'node:process'
import { build } from 'vite'

const require = createRequire(import.meta.url)
const dist = 'dist'
mkdirSync(dist, { recursive: true })
const staging = mkdtempSync(join(dist, '.build-'))

function replaceFile(source, target) {
  if (existsSync(target) && readFileSync(source).equals(readFileSync(target)))
    return
  renameSync(source, target)
}

try {
  await build({
    build: { outDir: staging, emptyOutDir: false },
  })
  execFileSync(execPath, [
    require.resolve('typescript/lib/tsc.js'),
    '-p',
    'tsconfig.server.json',
    '--outDir',
    join(staging, 'server'),
  ], { stdio: 'inherit' })

  // Keep the previous build readable until Vite and TypeScript both succeed.
  const assets = new Set(readdirSync(join(staging, 'assets')))
  for (const dir of ['assets', 'server']) {
    mkdirSync(join(dist, dir), { recursive: true })
    for (const file of readdirSync(join(staging, dir)))
      replaceFile(join(staging, dir, file), join(dist, dir, file))
  }
  replaceFile(join(staging, 'index.html'), join(dist, 'index.html'))
  for (const file of readdirSync(join(dist, 'assets'))) {
    if (/^index-[\w-]+\.(?:css|js)$/.test(file) && !assets.has(file))
      rmSync(join(dist, 'assets', file))
  }
}
finally {
  rmSync(staging, { recursive: true, force: true })
}
