import type { Buffer } from 'node:buffer'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { snapshot, stream, today } from './stream.js'

type Asset = [type: string, body: string | Buffer]

// Both src/server and dist/server are two levels below the package root.
const dist = new URL('../../dist/', import.meta.url)
const contentTypes = new Map([
  ['css', 'text/css'],
  ['js', 'text/javascript'],
])

function send(res: ServerResponse, status: number, type: string, body: Asset[1]) {
  res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8` })
  res.end(body)
}

export function createSnapshotRoutes(address: string) {
  const gateway = new URL(`http://${address}/v1/magpie/concurrency`)
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(gateway.hostname)
    || gateway.pathname !== '/v1/magpie/concurrency' || gateway.search || gateway.hash
    || gateway.username || gateway.password) {
    throw new Error('仅支持本机 Magpie 网关')
  }

  // Only the served page receives this run's data URL.
  const dataPath = `snapshot/${randomUUID()}`

  return {
    renderIndex: (html: string) => html.replace('SNAPSHOT_PATH', dataPath),
    async handle(req: IncomingMessage, res: ServerResponse, host: string, files = new Map<string, Asset>()) {
      const origin = `http://${host}`
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Referrer-Policy', 'no-referrer')
      if (req.headers.host !== host || ![undefined, 'null', origin].includes(req.headers.origin)) {
        return send(res, 403, 'text/plain', 'Forbidden')
      }
      // Both module scripts and API reads from Magpie's sandbox send Origin: null.
      if (req.headers.origin === 'null')
        res.setHeader('Access-Control-Allow-Origin', 'null')
      res.setHeader('Vary', 'Origin')
      if (req.method !== 'GET')
        return send(res, 405, 'text/plain', 'GET only')

      const file = req.url
        ? files.get(req.url)
        : undefined
      if (file) {
        res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'self' ${origin}; style-src 'self' ${origin}; connect-src 'self' ${origin}; base-uri 'none'; form-action 'none'`)
        return send(res, 200, ...file)
      }
      if (req.url === `/${dataPath}/events`) {
        return stream(gateway, res).catch(() => res.end())
      }
      const usage = req.url === `/${dataPath}/today`
      if (!usage && req.url !== `/${dataPath}`)
        return send(res, 404, 'text/plain', 'Not found')

      try {
        const data = usage
          ? await today(gateway)
          : await snapshot(gateway)
        return send(res, 200, 'application/json', JSON.stringify(data))
      }
      catch {
        return send(res, 503, 'text/plain', '暂时无法读取本机网关')
      }
    },
  }
}

export async function startService(port: number, address: string) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw new Error('无效的插件端口')
  const routes = createSnapshotRoutes(address)
  const host = `127.0.0.1:${port}`
  const files = new Map<string, Asset>()

  try {
    const html = readFileSync(new URL('index.html', dist), 'utf8')
    files.set('/', [
      'text/html',
      routes.renderIndex(html),
    ])
    const assets = new URL('assets/', dist)
    for (const file of readdirSync(assets, { withFileTypes: true })) {
      const type = contentTypes.get(file.name.split('.').at(-1) ?? '')
      if (file.isFile() && type) {
        files.set(`/assets/${file.name}`, [
          type,
          readFileSync(new URL(encodeURIComponent(file.name), assets)),
        ])
      }
    }
  }
  catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
      throw new Error('缺少页面构建产物，请运行 pnpm run build', { cause: error })
    throw error
  }

  const server = createServer((req, res) => routes.handle(req, res, host, files))
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  return server
}
