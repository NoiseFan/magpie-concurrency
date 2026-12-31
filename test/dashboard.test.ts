import type { App as VueApp } from 'vue'
import type { Snapshot } from '../src/dashboard'
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import Dashboard from '../src/App.vue'

const endpoint = '/snapshot/test'
const idle: Snapshot = {
  requests: 0,
  processing: 0,
  waiting: 0,
  available: true,
  active: [],
  finished: [],
}

class Connection {
  static open: Connection[] = []
  url: string
  onmessage?: (event: { data: string }) => void
  onerror?: () => void
  close = vi.fn()

  constructor(url: string) {
    this.url = url
    Connection.open.push(this)
  }

  send(snapshot: Snapshot) {
    this.onmessage?.({
      data: JSON.stringify(snapshot),
    })
  }
}

function message(event: string, data: object) {
  window.dispatchEvent(new MessageEvent('message', {
    source: window,
    data: { magpie: 1, event, data },
  }))
}

describe('dashboard', () => {
  let app: VueApp | undefined
  const root = document.createElement('div')
  const read = vi.fn<typeof fetch>()
  const text = (selector: string) => root.querySelector(selector)?.textContent?.trim()
  const toggle = () => root.querySelector<HTMLButtonElement>('#pause')?.click()
  const settled = () => vi.advanceTimersByTimeAsync(0)

  function mount() {
    app = createApp(Dashboard, { endpoint })
    app.mount(root)
  }

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: [
        'Date',
        'performance',
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
      ],
    })
    vi.stubGlobal('EventSource', Connection)
    vi.stubGlobal('fetch', read)
    read.mockReset().mockResolvedValue(Response.json({ ttftMs: 1250, tpotMs: 17.5, tokens: 1310 }))
    Connection.open = []
    document.body.append(root)
  })

  afterEach(() => {
    app?.unmount()
    app = undefined
    root.remove()
    document.documentElement.removeAttribute('data-theme')
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('renders live counts, daily usage, trend and expiring rows', async () => {
    mount()
    expect(text('#status')).toBe('正在连接')
    expect(Connection.open[0]?.url).toBe(`${endpoint}/events`)

    Connection.open[0]?.send({
      requests: 3,
      processing: 2,
      waiting: 1,
      available: false,
      active: [
        {
          agent: 'cli',
          model: 'demo',
          provider: 'local',
          phase: 'slot',
          waitMs: 70,
          runMs: null,
        },
        {
          agent: 'cli',
          model: 'demo',
          provider: 'local',
          phase: 'rpm',
          waitMs: 20,
          runMs: null,
        },
      ],
      finished: [
        {
          agent: 'codex',
          model: 'demo',
          provider: 'local',
          phase: 'done',
          waitMs: 0,
          runMs: 1230,
          remaining: 1000,
        },
      ],
    })
    await settled()
    expect(text('#status')).toBe('实时更新')
    expect(text('#total')).toBe('3')
    expect(text('#processing')).toBe('2')
    expect(text('#waiting')).toBe('1')
    expect(text('.caption')).toContain('处理峰值 2')
    expect(root.querySelector('#waitingLine')?.getAttribute('d')).toBeTruthy()
    expect(text('#timing')).toContain('暂时无法读取路由记录')
    expect(text('#rate')).toContain('1 个请求')
    expect(text('td[data-phase="slot"]')).toBe('排队中')
    expect(text('td[data-phase="slot"] + td')).toBe('≈ 70 毫秒')
    expect(text('.finished td:last-child')).toBe('1.2 秒')
    expect([
      text('#ttft'),
      text('#tpot'),
      text('#tokens'),
    ]).toEqual(['1.25', '17.50', '1,310'])

    await vi.advanceTimersByTimeAsync(1000)
    expect(root.querySelector('.finished')).toBeNull()
    expect(text('#total')).toBe('3')
  })

  it('pauses, honors host visibility and theme, and cleans up on unmount', async () => {
    mount()
    const first = Connection.open[0]!
    let resolve!: (response: Response) => void
    const reply = new Promise<Response>((done) => {
      resolve = done
    })
    read.mockReturnValueOnce(reply)
    first.send(idle)

    toggle()
    await nextTick()
    expect(text('#status')).toBe('已暂停')
    expect(text('#pause')).toBe('继续')
    expect(first.close).toHaveBeenCalledOnce()
    expect(read.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
    resolve(Response.json({ ttftMs: 1, tpotMs: 1, tokens: 80 }))
    await settled()
    expect(text('#tokens')).toBe('\u2014')

    message('visibility', { visible: false })
    toggle()
    expect(Connection.open).toHaveLength(1)
    message('visibility', { visible: true })
    expect(Connection.open).toHaveLength(2)
    message('theme', { dark: true })
    expect(document.documentElement.dataset.theme).toBe('dark')

    app?.unmount()
    app = undefined
    expect(Connection.open[1]?.close).toHaveBeenCalledOnce()
    message('visibility', { visible: true })
    expect(Connection.open).toHaveLength(2)
  })

  it('uses a fallback snapshot, shows an outage, then recovers via SSE', async () => {
    read.mockImplementation(async (path) => {
      if (path === endpoint)
        return Response.json(idle)
      return Response.json({ ttftMs: null, tpotMs: null, tokens: 0 })
    })
    mount()
    Connection.open[0]?.onerror?.()
    await settled()
    expect(text('#status')).toBe('每秒刷新')
    expect(text('#empty')).toBe('当前没有请求')
    expect(text('#tokens')).toBe('0')

    await vi.advanceTimersByTimeAsync(1000)
    read.mockResolvedValueOnce(new Response(null, { status: 503 }))
    Connection.open[1]?.onerror?.()
    await settled()
    expect(text('#status')).toBe('连接中断')
    expect(text('#total')).toBe('\u2014')
    expect(text('#tokens')).toBe('\u2014')
    expect(text('#error')).toContain('正在自动重试')

    await vi.advanceTimersByTimeAsync(1000)
    Connection.open[2]?.send(idle)
    await settled()
    expect(text('#status')).toBe('实时更新')
    expect(text('#total')).toBe('0')
    expect(root.querySelector('#error')).toBeNull()
    expect(read.mock.calls.filter(([url]) => url === `${endpoint}/today`)).toHaveLength(1)
  })
})
