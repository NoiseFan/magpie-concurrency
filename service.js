import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { snapshot, stream, today } from './stream.js'

export async function startService(port, address) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('无效的插件端口')
  const gateway = new URL(`http://${address}/v1/magpie/concurrency`)
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(gateway.hostname) ||
      gateway.pathname !== '/v1/magpie/concurrency' || gateway.search || gateway.hash ||
      gateway.username || gateway.password) throw new Error('仅支持本机 Magpie 网关')

  const host = `127.0.0.1:${port}`
  const origin = `http://${host}`
  // Sandbox frames send Origin: null. Only this page is given the per-run data URL.
  const dataPath = 'snapshot/' + randomUUID()
  const asset = file => readFileSync(new URL('./web/' + file, import.meta.url), 'utf8')
  const files = new Map([
    ['/', ['text/html', asset('index.html').replace('SNAPSHOT_PATH', dataPath)]],
    ['/app.js', ['text/javascript', asset('app.js')]],
    ['/style.css', ['text/css', asset('style.css')]],
  ])

  const server = createServer(async (req, res) => {
    const send = (status, type, body) => {
      res.writeHead(status, { 'Content-Type': type + '; charset=utf-8' })
      res.end(body)
    }
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    if (req.headers.host !== host || ![undefined, 'null', origin].includes(req.headers.origin)) {
      return send(403, 'text/plain', 'Forbidden')
    }
    if (req.method !== 'GET') return send(405, 'text/plain', 'GET only')
    const file = files.get(req.url)
    if (file) {
      res.setHeader('Content-Security-Policy',
        `default-src 'none'; script-src 'self' ${origin}; style-src 'self' ${origin}; connect-src 'self' ${origin}; base-uri 'none'; form-action 'none'`)
      return send(200, ...file)
    }
    if (req.headers.origin === 'null') res.setHeader('Access-Control-Allow-Origin', 'null')
    if (req.url === '/' + dataPath + '/events') {
      return stream(gateway, res).catch(() => res.end())
    }
    const usage = req.url === '/' + dataPath + '/today'
    if (!usage && req.url !== '/' + dataPath) return send(404, 'text/plain', 'Not found')

    try {
      const data = usage ? await today(gateway) : await snapshot(gateway)
      return send(200, 'application/json', JSON.stringify(data))
    } catch {
      return send(503, 'text/plain', '暂时无法读取本机网关')
    }
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  return server
}
