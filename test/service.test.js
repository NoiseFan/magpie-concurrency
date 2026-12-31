import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { beforeEach, describe, it, onTestFinished, vi } from 'vitest'
import { startService } from '@/server/service'

const command = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util')
  return {
    execFile: Object.assign(vi.fn(), { [promisify.custom]: command }),
  }
})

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
    assert.equal((await fetch(`${url}/events`)).status, 404)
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

it('waits for the previous host to release the port and shares concurrent starts', async () => {
  const previous = createServer()
  const port = await listen(previous)
  onTestFinished(() => previous.close())

  const startup = startService(port, '127.0.0.1:3425')
  const duplicate = startService(port, '127.0.0.1:3425')
  await new Promise(resolve => setTimeout(resolve, 50))
  await new Promise(resolve => previous.close(resolve))
  const server = await startup
  onTestFinished(() => {
    server.closeAllConnections()
    server.close()
  })

  assert.equal(await duplicate, server)
  const response = await fetch(`http://127.0.0.1:${port}/`)
  assert.equal(response.status, 200)
  assert.match(await response.text(), /name="snapshot" content="snapshot\//)
})

it('polling catches requests that finish between samples without forwarding raw trace data', async () => {
  let sample = 1
  let reads = 0
  const started = Date.now()
  const gateway = createServer((req, res) => {
    const path = req.url.replace('/v1/magpie/', '')
    if (path === 'concurrency') {
      reads++
      return res.end('{"requests":0,"waiting":0,"active":[]}')
    }
    assert.equal(path, sample === 1
      ? 'trace'
      : `trace?after=${sample - 1}`)
    res.end(JSON.stringify({
      now: new Date(started + sample * 1000).toISOString(),
      seq: sample,
      routes: sample === 2
        ? [
            {
              id: 8,
              done: true,
              time: new Date(started + 1250).toISOString(),
              ms: 50,
              agent: 'cli',
              session: 'private',
              prompt: 'private',
            },
          ]
        : [],
    }))
  })
  const { url } = await startTestService(gateway)
  const read = async () => (await fetch(url)).json()
  assert.deepEqual((await read()).finished, [])
  sample++
  const done = await read()
  assert.equal(done.finished[0].phase, 'done')
  assert.equal(done.finished[0].remaining, 2300)
  assert.equal(done.requests, 0)
  assert.ok(!JSON.stringify(done).includes('private'))
  sample++
  assert.equal((await read()).finished[0].remaining, 1300)
  assert.equal(reads, 3)
})

describe('account concurrency settings', () => {
  let url
  let entries
  let base
  const pin = 'demo/1234'
  const headers = { 'Origin': 'null', 'Content-Type': 'application/json' }
  const save = (change, requestHeaders = headers) => fetch(url, {
    method: 'POST',
    headers: requestHeaders,
    body: JSON.stringify(change),
  })

  beforeEach(async () => {
    vi.stubEnv('MAGPIE_EXE', '/test/magpie')
    onTestFinished(() => vi.unstubAllEnvs())
    command.mockReset().mockResolvedValue({ stdout: 'alias · at most 4 at once (Demo\'s)\n' })
    entries = [
      {
        provider: 'demo',
        providerName: 'Demo',
        kind: 'account',
        id: '1234',
        pin,
        label: 'alice@example.org',
        user: 'private',
        on: true,
      },
      {
        provider: 'demo',
        kind: 'key',
        id: 'off',
        pin: 'demo/off',
        on: false,
        label: 'off',
      },
    ]
    const service = await startTestService(createServer((req, res) => {
      assert.equal(req.url, '/v1/magpie/accounts')
      res.end(JSON.stringify({ data: entries }))
    }))
    base = service.base
    url = `${service.url}/accounts`
  })

  it('only looks up enabled accounts, masks email and keeps unknown settings unavailable', async () => {
    entries.push({
      provider: 'lab',
      kind: 'key',
      id: 'k',
      pin: 'lab/k',
      on: true,
      label: 'Test key',
    })
    command.mockResolvedValueOnce({ stdout: 'alias · at most 4 at once (Demo\'s)\n' })
      .mockResolvedValueOnce({ stdout: 'unknown private response' })
    const rows = await (await fetch(url)).json()
    assert.deepEqual(rows, [
      {
        pin,
        provider: 'Demo',
        kind: 'account',
        label: 'alic…@example.org',
        current: { limit: 4, inherited: true },
      },
      {
        pin: 'lab/k',
        provider: 'lab',
        kind: 'key',
        label: 'Test key',
        current: null,
      },
    ])
    assert.deepEqual(command.mock.calls.map(([, args]) => args), [
      [
        'provider',
        'account-concurrency',
        'demo',
        '1234',
      ],
      [
        'provider',
        'account-concurrency',
        'lab',
        'k',
      ],
    ])
  })

  it('shows up to six characters of an email name and keeps aliases intact', async () => {
    entries[0].label = 'exampleperson@example.org'
    assert.equal((await (await fetch(url)).json())[0].label, 'exampl…@example.org')
    entries[0].label = 'My work account'
    assert.equal((await (await fetch(url)).json())[0].label, 'My work account')
  })

  it('sets a limit, explicitly removes it and restores provider inheritance with confirmed values', async () => {
    for (const [limit, reply, current] of [
      [
        1000,
        'at most 1000 at once (its own)',
        { limit: 1000, inherited: false },
      ],
      [
        0,
        'no limit at once (its own)',
        { limit: 0, inherited: false },
      ],
      [
        null,
        'no limit at once',
        { limit: 0, inherited: true },
      ],
    ]) {
      command.mockResolvedValueOnce({ stdout: `private · ${reply}\n` })
      const response = await save({ pin, limit })
      assert.equal(response.status, 200)
      assert.deepEqual((await response.json()).current, current)
      assert.deepEqual(command.mock.lastCall[1], [
        'provider',
        'account-concurrency',
        'demo',
        '1234',
        String(limit ?? 'default'),
      ])
    }
    const unconfirmed = await save({ pin, limit: 4 })
    assert.equal(unconfirmed.status, 503)
    assert.ok(!(await unconfirmed.text()).includes('alias'))
  })

  it('rechecks an account switched off since loading and rejects unknown IDs and invalid values', async () => {
    await fetch(url)
    entries[0].on = false
    command.mockClear()
    assert.equal((await save({ pin, limit: 2 })).status, 404)
    assert.equal((await save({ pin: 'unknown', limit: 2 })).status, 404)
    for (const limit of [
      -1,
      1001,
      0.5,
      'default',
      false,
      undefined,
    ])
      assert.equal((await save({ pin, limit })).status, 400)
    assert.equal((await save({
      pin: 'a'.repeat(2048),
      limit: 2,
    })).status, 400)
    assert.equal(command.mock.calls.length, 0)
  })

  it('uses the exact login when a disabled account is named after the enabled account ID', async () => {
    entries[1] = { ...entries[1], kind: 'account', label: '1234' }
    command.mockResolvedValueOnce({ stdout: 'alias · at most 2 at once (its own)' })
    assert.equal((await save({ pin, limit: 2 })).status, 200)
    assert.deepEqual(command.mock.lastCall[1].slice(2), ['demo', 'private', '2'])
  })

  it('permits JSON from the sandbox only on the private route', async () => {
    const index = await fetch(base, {
      headers: { Origin: 'null' },
    })
    assert.equal(index.headers.get('access-control-allow-origin'), null)
    const check = await fetch(url, { method: 'OPTIONS', headers })
    assert.equal(check.status, 204)
    assert.equal(check.headers.get('access-control-allow-origin'), 'null')
    assert.match(check.headers.get('access-control-allow-methods'), /POST/)
    const change = { pin, limit: 1 }
    assert.equal((await save(change, { Origin: 'null' })).status, 403)
    assert.equal((await save(change, { ...headers, Origin: 'https://example.org' })).status, 403)
    assert.equal((await save(change, { 'Content-Type': 'application/json' })).status, 403)
    assert.equal(command.mock.calls.length, 0)
  })
})
