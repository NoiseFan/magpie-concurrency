import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { createAccounts } from './accounts.js'
import { createSnapshotReader, today } from './gateway.js'

type Asset = [type: string, body: string | Buffer]

// Both src/server and dist/server are two levels below the package root.
const dist = new URL('../../dist/', import.meta.url)
const contentTypes = new Map([
  ['css', 'text/css'],
  ['js', 'text/javascript'],
])
const services = new Map<string, Promise<Server>>()

function send(res: ServerResponse, status: number, type: string, body: Asset[1]) {
  res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8` })
  res.end(body)
}

async function readChange(req: IncomingMessage) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 1024)
      return null
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

async function handleAccounts(req: IncomingMessage, res: ServerResponse, accounts: ReturnType<typeof createAccounts>) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
    return send(res, 204, 'text/plain', '')
  }
  try {
    if (req.method === 'GET') {
      const reader = new AbortController()
      res.once('close', () => reader.abort())
      const rows = await accounts.list(reader.signal)
      if (!res.destroyed)
        send(res, 200, 'application/json', JSON.stringify(rows))
      return
    }
    if (req.method === 'POST') {
      if (!req.headers.origin || req.headers['content-type'] !== 'application/json')
        return send(res, 403, 'text/plain', 'Forbidden')
      const change = await readChange(req).catch(() => null)
      const result = await accounts.save(change)
      return send(res, result.status, 'application/json', JSON.stringify(result.row ?? null))
    }
  }
  catch {
    return send(res, 503, 'text/plain', '暂时无法确认账号并发设置')
  }
  return send(res, 405, 'text/plain', 'GET or POST only')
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
  const snapshot = createSnapshotReader(gateway)
  const accounts = createAccounts(gateway)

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
      // The index contains the random API path. Never expose it to cross-origin reads.
      if (req.headers.origin === 'null' && req.url !== '/')
        res.setHeader('Access-Control-Allow-Origin', 'null')
      res.setHeader('Vary', 'Origin')
      if (req.url === `/${dataPath}/accounts`)
        return handleAccounts(req, res, accounts)
      if (req.method !== 'GET')
        return send(res, 405, 'text/plain', 'GET only')

      const file = req.url
        ? files.get(req.url)
        : undefined
      if (file) {
        res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'self' ${origin}; style-src 'self' ${origin}; connect-src 'self' ${origin}; base-uri 'none'; form-action 'none'`)
        return send(res, 200, ...file)
      }
      const usage = req.url === `/${dataPath}/today`
      if (!usage && req.url !== `/${dataPath}`)
        return send(res, 404, 'text/plain', 'Not found')

      try {
        const data = usage
          ? await today(gateway)
          : await snapshot()
        return send(res, 200, 'application/json', JSON.stringify(data))
      }
      catch {
        return send(res, 503, 'text/plain', '暂时无法读取本机网关')
      }
    },
  }
}

async function openService(port: number, address: string) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw new Error('无效的插件端口')
  const routes = createSnapshotRoutes(address)
  const host = `127.0.0.1:${port}`
  const index = new URL('index.html', dist)
  let html = ''
  let files = new Map<string, Asset>()
  let previous = new Map<string, Asset>()

  function loadPage() {
    const next = readFileSync(index, 'utf8')
    if (next === html)
      return
    const updated = new Map<string, Asset>()
    updated.set('/', [
      'text/html',
      routes.renderIndex(next),
    ])
    const assets = new URL('assets/', dist)
    for (const file of readdirSync(assets, { withFileTypes: true })) {
      const type = contentTypes.get(file.name.split('.').at(-1) ?? '')
      if (file.isFile() && type) {
        updated.set(`/assets/${file.name}`, [
          type,
          readFileSync(new URL(encodeURIComponent(file.name), assets)),
        ])
      }
    }
    previous = files
    files = updated
    html = next
  }

  try {
    loadPage()
  }
  catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
      throw new Error('缺少页面构建产物，请运行 pnpm run build', { cause: error })
    throw error
  }

  const server = createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/' && req.headers.host === host) {
      try {
        loadPage()
      }
      catch (error) {
        console.warn('无法刷新本机并发监控页面', error)
      }
    }
    const assets = req.url && previous.has(req.url) && !files.has(req.url)
      ? previous
      : files
    return routes.handle(req, res, host, assets)
  })
  // Magpie may start the next plugin host while the previous one is still exiting.
  const deadline = Date.now() + 3000
  while (true) {
    try {
      const listening = once(server, 'listening')
      server.listen(port, '127.0.0.1')
      await listening
      return server
    }
    catch (error) {
      if (!(error instanceof Error) || !('code' in error) || error.code !== 'EADDRINUSE' || Date.now() >= deadline)
        throw error
      await delay(150)
    }
  }
}

export function startService(port: number, address: string) {
  const key = `${port}/${address}`
  const existing = services.get(key)
  if (existing)
    return existing

  const startup = openService(port, address).then((server) => {
    server.once('close', () => services.delete(key))
    return server
  }, (error: unknown) => {
    services.delete(key)
    throw error
  })
  services.set(key, startup)
  return startup
}
