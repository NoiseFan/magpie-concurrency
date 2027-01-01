import assert from 'node:assert/strict'
import { it } from 'vitest'
import { createMonitor } from '@/server/timing'

const time = ms => new Date(1790000000000 + ms).toISOString()
const idle = { requests: 0, waiting: 0, active: [] }
const route = {
  id: 42,
  agent: 'codex',
  provider: 'test',
  model: 'model',
  time: time(0),
  order: [
    { id: 'try', provider: 'test', accountId: '1' },
  ],
}
function counts(phase, ms) {
  return {
    requests: 1,
    waiting: phase === 'slot'
      ? 1
      : 0,
    active: [
      { route: 42, phase, ms },
    ],
  }
}

it('wait accrues before admission, then only execution grows, then both freeze for three seconds', () => {
  const monitor = createMonitor()
  const sample = (counts, ms, routes) => monitor.snapshot(counts, {
    now: time(ms),
    seq: ms,
    routes,
  }, [
    { pin: 'test/1', label: 'My alias', user: 'login@example.org' },
  ])
  const queued = sample(counts('slot', 850), 850, [
    {
      ...route,
      tries: [
        {
          id: 'try',
          start: time(50),
        },
      ],
    },
  ])
  assert.equal(queued.active[0].waitMs, 800)
  assert.equal(queued.active[0].runMs, null)
  assert.equal(queued.active[0].account, 'My alias')

  const started = {
    ...route,
    tries: [
      {
        id: 'try',
        start: time(50),
        queued: 920,
      },
    ],
  }
  const admitted = sample(counts('upstream', 1140), 1140, [started])
  assert.equal(admitted.active[0].waitMs, 920)
  assert.equal(admitted.active[0].runMs, 220)
  const next = sample(counts('upstream', 1500), 1500, [])
  assert.equal(next.active[0].waitMs, 920)
  assert.equal(next.active[0].runMs, 580)
  assert.equal(next.active[0].account, 'My alias')
  const complete = {
    ...started,
    done: true,
    status: 200,
    ms: 1740,
    session: 'private',
    order: [
      ...route.order,
      { user: 'private' },
    ],
  }
  const done = sample(idle, 1790, [complete])
  assert.equal(done.processing, 0)
  assert.equal(done.waiting, 0)
  assert.deepEqual(done.finished, [
    {
      agent: 'codex',
      provider: 'test',
      account: 'My alias',
      model: 'model',
      phase: 'done',
      waitMs: 920,
      runMs: 820,
      remaining: 2950,
    },
  ])
  const last = sample(idle, 4739, [complete])
  assert.equal(last.finished[0].remaining, 1)
  assert.equal(last.finished[0].runMs, 820)
  assert.equal(sample(idle, 4740, [complete]).finished.length, 0)
})

it('fast replies are retained even between samples, each retry contributes its queue once', () => {
  const trace = {
    seq: 1,
    now: time(350),
    routes: [
      {
        ...route,
        done: true,
        ms: 320,
        queued: 70,
        tries: [
          { queued: 30 },
          { queued: 70 },
        ],
      },
      {
        ...route,
        id: 43,
        done: true,
        ms: 190,
        queued: 80,
        status: 500,
        error: 'private',
      },
      {
        ...route,
        id: 44,
        done: true,
        ms: 150,
        status: 499,
        canceled: true,
      },
    ],
  }
  const view = createMonitor().snapshot(idle, trace)
  assert.deepEqual(view.finished.map(row => [row.phase, row.waitMs, row.runMs]), [
    ['done', 100, 220],
    ['failed', 80, 110],
    ['canceled', 0, 150],
  ])
  assert.ok(!JSON.stringify(view).includes('private'))
})

it('truncates aliases and login names with the same ten-character rule', () => {
  const monitor = createMonitor()
  const result = monitor.snapshot({
    requests: 1,
    waiting: 0,
    active: [
      { route: 42, phase: 'upstream', ms: 20 },
    ],
  }, {
    now: time(20),
    seq: 1,
    routes: [
      {
        ...route,
        tries: [
          {
            id: 'try',
            start: time(0),
          },
        ],
      },
    ],
  }, [
    { pin: 'test/1', label: 'ABCDEFGHIJK', user: 'login@example.org' },
  ])
  assert.equal(result.active[0].account, 'ABCDEFGHIJ...')
})

it('a missing trace never fabricates completion or a zero wait', () => {
  const monitor = createMonitor()
  const data = monitor.snapshot(counts('upstream', 900), null)
  assert.equal(data.available, false)
  assert.equal(data.active[0].waitMs, null)
  assert.equal(data.active[0].runMs, null)
  assert.deepEqual(monitor.snapshot(idle, null).finished, [])
})
