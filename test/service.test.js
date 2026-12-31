import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { beforeEach, describe, it, onTestFinished } from 'vitest'
import { startService } from '@/server/service'

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}

async function startTestService(gateway) {
  const address = `127.0.0.1:${await listen(gateway)}`
  onTestFinished(() => {
    gateway.closeAllConnections()
    gateway.close()
  })
  const probe = createServer()
  const port = await listen(probe)
  await new Promise(resolve => probe.close(resolve))
  const service = await startService(port, address)
  onTestFinished(() => {
    service.closeAllConnections()
    service.close()
  })
  const base = `http://127.0.0.1:${port}`
  const page = await (await fetch(base)).text()
  const url = new URL(page.match(/name="snapshot" content="([^"]+)"/)[1], base)
  return { base, page, url }
}

describe('the page reads only public request details from the current gateway', () => {
  let reply
  let calls
  let usage
  let trace
  let base
  let page
  let url
  const read = () => fetch(url, {
    headers: { Origin: 'null' },
  })

  beforeEach(async () => {
    calls = 0
    usage = undefined
    trace = { seq: 1, routes: [] }
    const gateway = createServer((req, res) => {
      if (req.url === '/v1/magpie/usage?period=today')
        return res.end(JSON.stringify(usage))
      if (req.url === '/v1/magpie/trace')
        return res.end(JSON.stringify(trace))
      assert.equal(req.url, '/v1/magpie/concurrency')
      assert.equal(req.method, 'GET')
      calls++
      res.end(JSON.stringify(reply))
    })
    const service = await startTestService(gateway)
    base = service.base
    page = service.page
    url = service.url
  })

  it('does not poll until asked and only accepts local page reads', async () => {
    assert.equal((await fetch(url, { method: 'POST' })).status, 405)
    assert.equal((await fetch(url, {
      headers: { Origin: 'https://example.org' },
    })).status, 403)
    assert.equal((await fetch(`${base}/snapshot/invalid`)).status, 404)
    assert.equal(calls, 0)
  })

  it('serves the built dashboard as relative assets usable by sandboxed pages', async () => {
    const script = page.match(/<script type="module"[^>]* src="([^"]+)"/)[1]
    const style = page.match(/<link rel="stylesheet"[^>]* href="([^"]+)"/)[1]
    for (const [path, type] of [
      [script, 'text/javascript'],
      [style, 'text/css'],
    ]) {
      assert.ok(path.startsWith('./assets/'))
      const asset = new URL(path, base)
      const response = await fetch(asset, {
        headers: { Origin: 'null' },
      })
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('content-type'), `${type}; charset=utf-8`)
      assert.equal(response.headers.get('access-control-allow-origin'), 'null')
      assert.ok((await response.text()).length > 0)
      assert.equal((await fetch(asset, {
        headers: { Origin: 'https://example.org' },
      })).status, 403)
    }
    assert.equal(calls, 0)
  })

  it('daily metrics use measured samples, count cache once and omit private fields', async () => {
    usage = {
      input: 40,
      output: 20,
      reasoning: 5,
      cache_read: 3200000000,
      cache_write: 10,
      cache_write_1h: 7,
      timed: 4,
      ttft_ms: 5000,
      decode_ms: 210,
      decode_out: 12,
      decode_n: 2,
      sessions: [
        { name: 'private' },
      ],
      accounts: ['private'],
    }
    const response = await fetch(`${url}/today`, {
      headers: { Origin: 'null' },
    })
    assert.equal(response.headers.get('access-control-allow-origin'), 'null')
    assert.deepEqual(await response.json(), { ttftMs: 1250, tpotMs: 17.5, tokens: 3200000070 })
  })

  it('a day without timings is distinct from missing usage', async () => {
    usage = {
      input: 0,
      output: 0,
      cache_read: 0,
      cache_write: 0,
    }
    assert.deepEqual(await (await fetch(`${url}/today`)).json(), { ttftMs: null, tpotMs: null, tokens: 0 })
    usage = {
      ...usage,
      timed: 0,
      ttft_ms: 0,
      decode_ms: 10,
      decode_out: 0,
    }
    assert.equal((await (await fetch(`${url}/today`)).json()).tpotMs, null)
    usage = {}
    assert.equal((await fetch(`${url}/today`)).status, 503)
  })

  it('subtracts the queue once, ignores tool waits and omits account and session data', async () => {
    trace = {
      seq: 7,
      now: '2026-12-30T08:00:01Z',
      routes: [
        {
          id: 19,
          time: '2026-12-30T08:00:00.666Z',
          tries: [
            { queued: 100 },
          ],
          folder: 'private',
        },
      ],
    }
    reply = {
      requests: 3,
      waiting: 1,
      tools: 4,
      data: {
        account: { busy: 2, waiting: 1 },
      },
      keys: {
        key: { waiting: 1 },
      },
      active: [
        {
          agent: 'codex',
          model: 'demo',
          provider: 'local',
          session: 'private',
          ms: 334,
          route: 19,
        },
        { agent: 'cli', phase: 'rpm', ms: 19 },
        { agent: 'cli', phase: 'slot', ms: 3 },
      ],
    }
    const response = await read()
    assert.equal(response.headers.get('access-control-allow-origin'), 'null')
    assert.deepEqual(await response.json(), {
      requests: 3,
      processing: 2,
      waiting: 1,
      available: true,
      finished: [],
      active: [
        {
          agent: 'codex',
          model: 'demo',
          provider: 'local',
          waitMs: 100,
          runMs: 234,
          phase: '',
        },
        {
          agent: 'cli',
          model: '',
          provider: '',
          waitMs: 19,
          runMs: null,
          phase: 'rpm',
        },
        {
          agent: 'cli',
          model: '',
          provider: '',
          waitMs: 3,
          runMs: null,
          phase: 'slot',
        },
      ],
    })
  })

  it('never reports malformed data as idle or a negative count, and recovers', async () => {
    for (reply of [
      {},
      { requests: 0, waiting: 1, active: [] },
      { requests: 2, active: [] },
    ]) {
      assert.equal((await read()).status, 503)
    }
    reply = { requests: 0, waiting: 0, active: [] }
    assert.deepEqual(await (await read()).json(), {
      ...reply,
      processing: 0,
      finished: [],
      available: true,
    })
  })
})

it('rejects non-local gateways before starting a listener', async () => {
  await assert.rejects(startService(34671, 'example.org:3425'), /本机/)
})

it('sSE catches a whole request between samples and never forwards raw route data', { timeout: 5000 }, async () => {
  let events
  let seq = 1
  let reads = 0
  const gateway = createServer((req, res) => {
    const path = req.url.replace('/v1/magpie/', '')
    if (path === 'route-events/snapshot')
      return res.end('{"cursor":"one"}')
    if (path === 'route-events?after=one') {
      events = res
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.flushHeaders()
      return
    }
    if (path === 'concurrency') {
      reads++
      return res.end('{"requests":0,"waiting":0,"active":[]}')
    }
    assert.equal(path, seq === 1
      ? 'trace'
      : 'trace?after=1')
    const now = new Date().toISOString()
    res.end(JSON.stringify({
      now,
      seq,
      routes: seq === 1
        ? []
        : [
            {
              id: 8,
              done: true,
              time: now,
              ms: 0,
              agent: 'cli',
              session: 'private',
              prompt: 'private',
            },
          ],
    }))
  })
  const { url } = await startTestService(gateway)
  const response = await fetch(`${url}/events`, {
    headers: { Origin: 'null' },
  })
  assert.equal(response.headers.get('content-type'), 'text/event-stream')
  assert.equal(response.headers.get('access-control-allow-origin'), 'null')
  const chunks = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  async function next() {
    while (true) {
      if (pending.includes('\n\n')) {
        const [event, ...rest] = pending.split('\n\n')
        pending = rest.join('\n\n')
        if (event.startsWith('data: '))
          return JSON.parse(event.slice(6))
      }
      else {
        const { value, done } = await chunks.read()
        assert.equal(done, false)
        pending += value
      }
    }
  }
  assert.deepEqual((await next()).finished, [])
  seq++
  const closed = once(events, 'close')
  events.write('event: route\ndata: {"kind":"request_finished","unwanted":"private"}\n\n')
  const final = await next()
  assert.equal(final.finished[0].phase, 'done')
  assert.equal(final.requests, 0)
  assert.ok(!JSON.stringify(final).includes('private'))
  assert.equal(reads, 2)
  await chunks.cancel()
  await closed
})
