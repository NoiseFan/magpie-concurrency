import type { App as VueApp } from 'vue'
import type { Snapshot } from '@/server/types'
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
  accountActivity: [],
  active: [],
  finished: [],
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

  const account = {
    provider: 'Demo',
    kind: 'account',
    label: 'Example',
    pin: 'demo/1234',
    current: { inherited: true, limit: 4 },
  }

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
      ],
    })
    vi.stubGlobal('fetch', read)
    read.mockReset().mockImplementation(async (path) => {
      if (path === endpoint)
        return Response.json(idle)
      if (path === `${endpoint}/accounts`)
        return Response.json([account])
      return Response.json({ ttftMs: 1250, tpotMs: 17.5, tokens: 1310 })
    })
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
    read.mockResolvedValueOnce(Response.json({
      requests: 3,
      processing: 2,
      waiting: 1,
      available: false,
      accountActivity: [
        { label: '账号 A', count: 10 },
        { label: '账号 B', count: 2 },
      ],
      active: [
        {
          agent: 'cli',
          model: 'demo',
          provider: 'local',
          account: '账号 A',
          phase: 'slot',
          waitMs: 70,
          runMs: null,
        },
        {
          agent: 'cli',
          model: 'demo',
          provider: 'local',
          account: '账号 B',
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
          account: '账号 C',
          phase: 'done',
          waitMs: 0,
          runMs: 1230,
          remaining: 900,
        },
      ],
    }))
    mount()
    expect(text('#status')).toBe('正在连接')
    expect(read.mock.calls[0]?.[0]).toBe(endpoint)
    await settled()
    expect(text('#status')).toBe('实时刷新')
    expect(root.querySelector('main > header + section.overview')).toBeTruthy()
    const toolbar = root.querySelectorAll('header b, header #status, header .formula, header button')
    expect(Array.from(toolbar, el => el.id || el.className)).toEqual([
      'maximum',
      'status',
      'formula',
      'settings',
      'pause',
    ])
    expect(text('.request-count')).toBe('最大 4 个请求')
    expect(text('#processing')).toBe('2')
    expect(text('#waiting')).toBe('1')
    expect(text('.caption')).toContain('处理峰值 2')
    expect(root.querySelector('#waitingLine')?.getAttribute('d')).toBeTruthy()
    expect(text('#timing')).toContain('暂时无法读取路由记录')
    expect(text('#rate')).toContain('1 个请求')
    expect(text('td[data-phase="slot"]')).toBe('排队中')
    expect(text('td[data-phase="slot"] + td')).toBe('≈ 70 毫秒')
    expect(text('th:nth-child(3)')).toBe('账号')
    expect(text('th:nth-child(4)')).toBe('提供商')
    expect(text('tbody > tr:first-child td:nth-child(3)')).toBe('账号 A')
    expect(text('.finished td:nth-child(3)')).toBe('账号 C')
    expect(root.querySelectorAll('.today > div')).toHaveLength(3)
    const accountItems = root.querySelectorAll('.today + .account-activity > dt + dd .account-activity-item')
    expect(Array.from(accountItems, item => [
      item.querySelector('.account-activity-name')?.textContent,
      item.querySelector('strong')?.textContent,
    ])).toEqual([
      ['账号 A', '10'],
      ['账号 B', '2'],
    ])
    expect(text('.finished td:last-child')).toBe('1.2 秒')
    expect([
      text('#ttft'),
      text('#tpot'),
      text('#tokens'),
    ]).toEqual(['1.25', '17.50', '1,310'])

    await vi.advanceTimersByTimeAsync(900)
    expect(root.querySelector('.finished')).toBeNull()
    expect(text('#processing')).toBe('2')

    read.mockResolvedValueOnce(Response.json({
      ...idle,
      requests: 1,
      processing: 1,
      accountActivity: [
        { label: '账号 A', count: 1 },
      ],
    }))
    await vi.advanceTimersByTimeAsync(100)
    expect(root.querySelector('.account-activity')).toBeNull()
    expect(text('#processing')).toBe('1')
    expect(text('#ttft')).toBe('1.25')
  })

  it('pauses, honors host visibility and theme, and cleans up on unmount', async () => {
    let resolve!: (response: Response) => void
    const reply = new Promise<Response>((done) => {
      resolve = done
    })
    read.mockReturnValueOnce(reply)
    mount()
    await vi.advanceTimersByTimeAsync(2000)
    expect(read).toHaveBeenCalledOnce()

    toggle()
    await nextTick()
    expect(text('#status')).toBe('已暂停')
    expect(text('#pause')).toBe('继续')
    expect(read.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
    resolve(Response.json(idle))
    await settled()
    expect(text('#processing')).toBe('\u2014')

    message('visibility', { visible: false })
    toggle()
    await vi.advanceTimersByTimeAsync(2000)
    expect(read).toHaveBeenCalledOnce()
    message('visibility', { visible: true })
    expect(read.mock.calls.map(([url]) => url)).toEqual([endpoint, endpoint, `${endpoint}/accounts`])
    message('theme', { dark: true })
    expect(document.documentElement.dataset.theme).toBe('dark')

    app?.unmount()
    app = undefined
    expect(read.mock.calls[1]?.[1]?.signal?.aborted).toBe(true)
    expect(read.mock.calls[2]?.[1]?.signal?.aborted).toBe(true)
    message('visibility', { visible: true })
    await vi.advanceTimersByTimeAsync(2000)
    expect(read).toHaveBeenCalledTimes(3)
  })

  it('polls each second and recovers from an outage', async () => {
    read.mockImplementation(async (path) => {
      if (path === endpoint)
        return Response.json(idle)
      if (path === `${endpoint}/accounts`)
        return Response.json([account])
      return Response.json({ ttftMs: null, tpotMs: null, tokens: 0 })
    })
    mount()
    await settled()
    expect(text('#status')).toBe('实时刷新')
    expect(text('#empty')).toBe('当前没有请求')
    expect(text('#account-activity')).toBe('\u2014')
    expect(text('#tokens')).toBe('0')

    await vi.advanceTimersByTimeAsync(999)
    expect(read.mock.calls.filter(([url]) => url === endpoint)).toHaveLength(1)
    read.mockResolvedValueOnce(new Response(null, { status: 503 }))
    await vi.advanceTimersByTimeAsync(1)
    expect(text('#status')).toBe('连接中断')
    expect(text('#processing')).toBe('\u2014')
    expect(text('#tokens')).toBe('\u2014')
    expect(text('.heading > h2 + #error[role="alert"]')).toContain('正在自动重试')

    await vi.advanceTimersByTimeAsync(1000)
    expect(text('#status')).toBe('实时刷新')
    expect(text('#processing')).toBe('0')
    expect(root.querySelector('#error')).toBeNull()
    expect(read.mock.calls.filter(([url]) => url === endpoint)).toHaveLength(3)
    expect(read.mock.calls.filter(([url]) => url === `${endpoint}/today`)).toHaveLength(1)
  })

  const button = (selector: string) => root.querySelector<HTMLButtonElement>(selector)!
  const enter = async (value: string) => {
    const input = root.querySelector<HTMLInputElement>('.edit input')!
    input.value = value
    input.dispatchEvent(new Event('input'))
    await nextTick()
  }

  it('sums finite account limits and avoids per-second CLI reads', async () => {
    let accounts: unknown[] = [
      account,
      {
        ...account,
        pin: 'demo/5678',
        current: { inherited: false, limit: 3 },
      },
    ]
    const unlimited = {
      ...account,
      pin: 'demo/9012',
      current: { inherited: true, limit: 0 },
    }
    read.mockImplementation(async (path) => {
      if (path === `${endpoint}/accounts`)
        return Response.json(accounts)
      if (path === endpoint) {
        return Response.json({
          ...idle,
          requests: 2,
          processing: 1,
          waiting: 1,
        })
      }
      return Response.json({ ttftMs: null, tpotMs: null, tokens: 0 })
    })
    mount()
    await settled()
    expect(text('#processing')).toBe('1')
    expect(text('#maximum')).toBe('7')
    accounts.push(unlimited)
    await vi.advanceTimersByTimeAsync(59000)
    expect(read.mock.calls.filter(([url]) => url === `${endpoint}/accounts`)).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(text('#maximum')).toBe('7')
    expect(text('.request-count')).toBe('最大 7 个请求')
    accounts = [unlimited]
    await vi.advanceTimersByTimeAsync(60000)
    expect(text('.request-count')).toContain('并发不限')
    accounts = [
      account,
      { ...unlimited, current: null },
    ]
    await vi.advanceTimersByTimeAsync(60000)
    expect(text('#maximum')).toBe('\u2014')
    expect(text('#status')).toBe('实时刷新')
    accounts = []
    await vi.advanceTimersByTimeAsync(10000)
    expect(text('#maximum')).toBe('0')
  })

  it('reads fresh provider limits on return without waiting for the one-minute cache', async () => {
    mount()
    await settled()
    expect(text('#maximum')).toBe('4')
    message('visibility', { visible: false })
    const changed = {
      ...account,
      current: { inherited: true, limit: 2 },
    }
    read.mockImplementation(async (path) => {
      if (path === `${endpoint}/accounts`)
        return Response.json([changed])
      return Response.json(idle)
    })
    message('visibility', { visible: true })
    message('visibility', { visible: true })
    await vi.advanceTimersByTimeAsync(2000)
    expect(text('#maximum')).toBe('2')
    expect(read.mock.calls.filter(([path]) => path === `${endpoint}/accounts`)).toHaveLength(2)
  })

  it('rechecks limits after document and host visibility return together while monitoring stays paused', async () => {
    mount()
    await settled()
    toggle()
    read.mockClear()
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    document.dispatchEvent(new Event('visibilitychange'))
    message('visibility', { visible: false })
    message('visibility', { visible: true })
    expect(read).not.toHaveBeenCalled()
    read.mockResolvedValueOnce(Response.json([
      account,
      { ...account, pin: 'demo/b' },
    ]))
    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(2000)
    expect(text('#maximum')).toBe('8')
    expect(text('#status')).toBe('已暂停')
    expect(read).toHaveBeenCalledOnce()
    expect(read.mock.calls[0][0]).toBe(`${endpoint}/accounts`)
  })

  it('ignores the old provider read when it arrives after a more recent return', async () => {
    mount()
    await settled()
    toggle()
    let finish!: (response: Response) => void
    read.mockReturnValueOnce(new Promise<Response>((resolve) => {
      finish = resolve
    }))
    message('visibility', { visible: false })
    message('visibility', { visible: true })
    const oldSignal = read.mock.lastCall?.[1]?.signal
    message('visibility', { visible: false })
    expect(oldSignal?.aborted).toBe(true)
    read.mockResolvedValueOnce(Response.json([
      {
        ...account,
        current: { inherited: false, limit: 2 },
      },
    ]))
    message('visibility', { visible: true })
    await settled()
    finish(Response.json([account]))
    await settled()
    expect(text('#maximum')).toBe('2')
  })

  it('refreshes an open settings page on return, preserving only unsaved drafts', async () => {
    await openSettings([
      account,
      { ...account, pin: 'demo/5678' },
    ])
    await enter('7')
    message('visibility', { visible: false })
    await settled()
    read.mockResolvedValueOnce(Response.json([
      {
        ...account,
        current: { inherited: false, limit: 2 },
      },
      {
        ...account,
        pin: 'demo/9012',
        current: { inherited: false, limit: 3 },
      },
    ]))
    message('visibility', { visible: true })
    await settled()
    expect([
      ...root.querySelectorAll('input'),
    ].map(i => i.value)).toEqual(['7', '3'])
    expect(text('.limit strong')).toBe('2')
    expect(text('.accounts')).not.toContain('5678')
    button('.heading button').click()
    await settled()
    expect(text('#maximum')).toBe('5')
    expect(text('#status')).toBe('已暂停')
  })

  it('waits for a pending save before reloading the settings on return', async () => {
    await openSettings([account])
    await enter('6')
    let finish!: (response: Response) => void
    read.mockClear().mockReturnValueOnce(new Promise<Response>((resolve) => {
      finish = resolve
    }))
    button('.edit button').click()
    await nextTick()
    message('visibility', { visible: false })
    await nextTick()
    message('visibility', { visible: true })
    await settled()
    expect(read).toHaveBeenCalledOnce()
    const saved = {
      ...account,
      current: { inherited: false, limit: 6 },
    }
    read.mockResolvedValueOnce(Response.json([
      saved,
      { ...account, pin: 'demo/other' },
    ]))
    finish(Response.json(saved))
    await settled()
    expect(read).toHaveBeenCalledTimes(2)
    expect(root.querySelectorAll('.account')).toHaveLength(2)
    button('.heading button').click()
    await settled()
    expect(text('#maximum')).toBe('10')
  })

  it('updates the total on return from settings even while paused, ignoring unsaved edits', async () => {
    mount()
    await settled()
    expect(text('#maximum')).toBe('4')
    toggle()
    button('#settings').click()
    await settled()
    await enter('6')
    read.mockResolvedValueOnce(Response.json({
      ...account,
      current: { inherited: false, limit: 6 },
    }))
    button('.edit button').click()
    await settled()
    await enter('12')
    button('.heading button').click()
    await settled()
    expect(text('#maximum')).toBe('6')
    expect(text('#status')).toBe('已暂停')
  })

  it('loads settings on demand, saves one override, restores the default and resumes polling', async () => {
    mount()
    await settled()
    expect(read.mock.calls).toHaveLength(3)
    read.mockResolvedValueOnce(Response.json([account]))
    button('#settings').click()
    await settled()
    expect(read.mock.lastCall?.[0]).toBe(`${endpoint}/accounts`)
    expect(text('.limit strong')).toBe('4')
    expect(text('.limit small')).toBe('沿用供应商')
    expect(button('.edit button').disabled).toBe(true)
    await vi.advanceTimersByTimeAsync(2000)
    expect(read.mock.calls).toHaveLength(4)

    for (const value of ['-1', '1.5', '2e1', '1001']) {
      await enter(value)
      expect(text('[role=alert]')).toContain('0 到 1000')
      expect(button('.edit button').disabled).toBe(true)
    }
    await enter('0')
    read.mockResolvedValueOnce(Response.json({
      ...account,
      current: { inherited: false, limit: 0 },
    }))
    button('.edit button').click()
    button('.edit button').click()
    await settled()
    expect(read.mock.calls).toHaveLength(5)
    expect(read.mock.lastCall?.[1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ pin: account.pin, limit: 0 }),
    })
    expect(text('.limit strong')).toBe('不限')
    expect(text('.limit small')).toBe('单独设置')
    expect(text('[role=status]')).toBe('已保存')

    await enter('')
    read.mockResolvedValueOnce(Response.json(account))
    button('.edit button').click()
    await settled()
    expect(read.mock.lastCall?.[1]?.body).toBe(JSON.stringify({ pin: account.pin, limit: null }))
    expect(text('.limit strong')).toBe('4')
    button('.heading button').click()
    await settled()
    expect(text('#status')).toBe('实时刷新')
    expect(read.mock.calls.filter(([url]) => url === endpoint)).toHaveLength(2)
  })

  async function openSettings(accounts: typeof account[]) {
    mount()
    await settled()
    toggle()
    read.mockResolvedValueOnce(Response.json(accounts))
    button('#settings').click()
    await settled()
  }

  it('removes a disabled account without discarding other edits or counting its old limit while paused', async () => {
    const second = { ...account, label: 'Other', pin: 'demo/5678' }
    await openSettings([account, second])
    const inputs = root.querySelectorAll<HTMLInputElement>('.edit input')
    inputs[1].value = '9'
    inputs[1].dispatchEvent(new Event('input'))
    await enter('2')
    read.mockResolvedValueOnce(new Response(null, { status: 404 }))
    button('.edit button').click()
    await settled()
    expect(inputs[0].isConnected).toBe(false)
    expect(inputs[1].value).toBe('9')
    expect(text('.account-toolbar strong')).toContain('1')
    expect(text('.removed')).toContain('Example')
    await enter('3')
    button('.heading button').click()
    await settled()
    expect(text('#maximum')).toBe('4')
    expect(text('#status')).toBe('已暂停')
  })

  it('does not reuse an unconfirmed limit after a failed save', async () => {
    await openSettings([account])
    await enter('2')
    read.mockResolvedValueOnce(new Response(null, { status: 503 }))
    button('.edit button').click()
    await settled()
    expect(text('.unavailable')).toContain('未能确认')
    expect(root.querySelector('.edit input')).toBeNull()
    button('.heading button').click()
    await settled()
    expect(text('#maximum')).toBe('\u2014')
  })

  it('locks every input during a save and accepts Enter on the next row once done', async () => {
    const second = { ...account, pin: 'demo/5678' }
    await openSettings([account, second])
    const inputs = root.querySelectorAll<HTMLInputElement>('.edit input')
    await enter('3')
    let finish!: (response: Response) => void
    read.mockReturnValueOnce(new Promise<Response>((resolve) => {
      finish = resolve
    }))
    button('.edit button').click()
    await nextTick()
    expect([...inputs].every(input => input.disabled)).toBe(true)
    finish(Response.json({
      ...account,
      current: { inherited: false, limit: 3 },
    }))
    await settled()
    expect([...inputs].every(input => !input.disabled)).toBe(true)
    read.mockResolvedValueOnce(Response.json({
      ...second,
      current: { inherited: false, limit: 2 },
    }))
    inputs[1].value = '2'
    inputs[1].dispatchEvent(new Event('input'))
    inputs[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    await settled()
    expect(read.mock.lastCall?.[1]?.body).toBe(JSON.stringify({ pin: second.pin, limit: 2 }))
    expect(root.querySelectorAll('.limit strong')[1].textContent).toBe('2')
  })

  it('disambiguates masked names in the visible details and the accessible input names', async () => {
    await openSettings([
      { ...account, pin: 'demo/aaaa1234' },
      { ...account, pin: 'demo/bbbb1234' },
      { ...account, pin: 'demo/cccc5678' },
    ])
    const details = [
      ...root.querySelectorAll('.identity small'),
    ].map(node => node.textContent)
    expect(details[0]).toContain('aaaa1234')
    expect(details[1]).toContain('bbbb1234')
    expect(details[2]).toMatch(/ID 5678$/)
    const labels = [
      ...root.querySelectorAll('input'),
    ].map(node => node.getAttribute('aria-label'))
    expect(new Set(labels).size).toBe(3)
    for (const [i, label] of labels.entries()) {
      expect(label).toContain(account.label)
      expect(label).toContain(details[i])
    }
  })

  it('handles empty and unavailable accounts and preserves a manual pause on return', async () => {
    mount()
    await settled()
    toggle()
    read.mockResolvedValueOnce(Response.json([]))
    button('#settings').click()
    await settled()
    expect(text('.notice')).toContain('暂无已启用')
    expect(root.querySelector('.account-toolbar button')).toBeNull()
    read.mockResolvedValueOnce(new Response(null, { status: 503 }))
    button('.heading button').click()
    await nextTick()
    button('#settings').click()
    await settled()
    expect(text('[role=alert]')).toContain('无法读取账号')
    read.mockResolvedValueOnce(Response.json([
      account,
      { ...account, pin: 'demo/5678', current: null },
    ]))
    button('.heading button').click()
    await nextTick()
    button('#settings').click()
    await settled()
    expect(text('.unavailable')).toContain('无法读取并发上限')
    expect(root.querySelectorAll('.edit input')).toHaveLength(1)
    await enter('2')
    read.mockResolvedValueOnce(new Response(null, { status: 404 }))
    button('.edit button').click()
    await settled()
    expect(text('.removed')).toContain('停用或移除')
    expect(root.querySelector('.edit input')).toBeNull()
    expect(root.querySelectorAll('.account')).toHaveLength(1)
    button('.heading button').click()
    await vi.advanceTimersByTimeAsync(2000)
    expect(text('#status')).toBe('已暂停')
    expect(read.mock.calls.filter(([url]) => url === endpoint)).toHaveLength(1)
  })
})
