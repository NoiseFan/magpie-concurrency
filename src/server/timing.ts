import type { AccountActivity, FinishedRow, GatewayAccount, RequestRow, Snapshot } from './types.js'

interface GatewayRequest {
  agent?: unknown
  model?: unknown
  provider?: unknown
}

interface ActiveRequest extends GatewayRequest {
  route?: number
  phase?: unknown
  ms?: unknown
}

interface GatewayRoute extends GatewayRequest {
  id?: unknown
  time?: string
  tries?: { id?: string, queued?: number, start?: string }[]
  order?: { id?: string, provider?: string, accountId?: string }[]
  ms?: number
  queued?: number
  done?: boolean
  canceled?: boolean
  status?: number
  error?: unknown
}

export interface GatewayCounts {
  requests?: unknown
  waiting?: unknown
  active?: ActiveRequest[]
  data?: Record<string, { busy?: unknown }>
}

export interface GatewayTrace {
  seq?: unknown
  now?: string
  ids?: number[]
  routes?: GatewayRoute[]
}

type RouteTiming = (
  { wait: number, attempt: number, end?: never } | (Omit<RequestRow, 'account'> & { end: number })
) & { accountPin?: string }

export function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function text(value: unknown) {
  return typeof value === 'string'
    ? value
    : ''
}
function fields(row: GatewayRequest) {
  return {
    agent: text(row.agent),
    model: text(row.model),
    provider: text(row.provider),
  }
}

// Only use the attempted route's account. Other entries are routing candidates.
function timing(route: GatewayRoute): RouteTiming | null {
  const tries = route.tries ?? []
  const last = tries.at(-1)
  const chosen = last?.id && route.order?.find(item => item.id === last.id)
  const accountPin = chosen && chosen.provider && chosen.accountId
    ? `${chosen.provider}/${chosen.accountId}`
    : undefined
  // route.queued can repeat the answering try. Previous tries may also have queued.
  const earlier = tries.slice(0, -1).reduce((sum, item) => sum + (item.queued ?? 0), 0)
  const wait = earlier + (last?.queued ?? route.queued ?? 0)
  const start = Date.parse(route.time ?? '')
  const ms = route.ms ?? 0
  if (!isCount(wait) || !isCount(ms) || !Number.isFinite(start))
    return null
  if (!route.done) {
    return {
      wait,
      attempt: Date.parse(last?.start ?? ''),
      accountPin,
    }
  }
  const phase = route.canceled || route.status === 499
    ? 'canceled'
    : route.error || (route.status ?? 0) >= 400
      ? 'failed'
      : 'done'
  const waitMs = Math.min(wait, ms)
  return {
    ...fields(route),
    phase,
    waitMs,
    runMs: ms - waitMs,
    end: start + ms,
    accountPin,
  }
}

function activeRow(row: ActiveRequest, record: RouteTiming | undefined, now: number, account = ''): RequestRow {
  const phase = text(row.phase)
  const waiting = phase === 'slot' || phase === 'rpm'
  const item: RequestRow = {
    ...fields(row),
    account,
    phase,
    waitMs: null,
    runMs: null,
  }
  if (!isCount(row.ms))
    return item
  if (record?.end !== undefined)
    return { ...item, waitMs: record.waitMs, runMs: record.runMs }
  if (waiting) {
    // The running try reports its final queue time only once it gets a slot.
    const attempt = record?.attempt ?? Number.NaN
    const elapsed = Number.isFinite(attempt)
      ? now - attempt
      : row.ms
    item.waitMs = Math.min(row.ms, (record?.wait ?? 0) + Math.max(0, elapsed))
  }
  else if (record) {
    item.waitMs = Math.min(row.ms, record.wait)
    item.runMs = row.ms - item.waitMs
  }
  return item
}

function collectFinished(records: Map<number, RouteTiming>, active: ActiveRequest[], retainedIds: number[], now: number, names: Map<string, string>) {
  const activeIds = new Set(active.map(row => row.route))
  const finished: FinishedRow[] = []
  const retained = new Set(retainedIds)
  for (const [id, item] of records) {
    if (item.end === undefined) {
      if (!activeIds.has(id) && !retained.has(id))
        records.delete(id)
      continue
    }
    const remaining = Math.min(3000, item.end + 3000 - now)
    if (remaining <= 0) {
      records.delete(id)
    }
    else if (!activeIds.has(id)) {
      const { end, accountPin, ...row } = item
      finished.push({ ...row, account: names.get(accountPin ?? '') ?? '', remaining })
    }
  }
  finished.sort((a, b) => b.remaining - a.remaining)
  return finished
}

function displayAccountName(label: unknown, user: unknown) {
  const raw = text(label).trim() || text(user).trim()
  if (!raw)
    return ''
  // Some gateway labels append a bracketed plan to the login.
  const address = raw.split('[', 1)[0].trim()
  const name = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(address)
    ? address
    : raw
  const characters = Array.from(name)
  return characters.length > 10
    ? `${characters.slice(0, 10).join('')}...`
    : name
}

function accountDetails(accounts: GatewayAccount[], data: GatewayCounts['data']) {
  const names = new Map<string, string>()
  const accountActivity: AccountActivity[] = []
  for (const { provider, pin, label, user, kind } of accounts) {
    const name = displayAccountName(label, user)
    if (!name)
      continue
    names.set(pin, name)
    const busy = kind === 'account' && user && data?.[`${provider}@${user}`]?.busy
    if (isCount(busy) && busy > 0)
      accountActivity.push({ label: name, count: busy })
  }
  accountActivity.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
  return { names, accountActivity }
}

export function createMonitor() {
  const records = new Map<number, RouteTiming>()
  let seq = 0
  return {
    get seq() { return seq },
    snapshot({ requests, waiting, active, data }: GatewayCounts, trace: GatewayTrace | null, accounts: GatewayAccount[] = []): Snapshot {
      if (!isCount(requests) || !isCount(waiting) || waiting > requests || !Array.isArray(active)) {
        throw new Error('Invalid snapshot')
      }
      const sequence = trace?.seq
      const routes = trace?.routes
      const available = Array.isArray(routes) && isCount(sequence)
      const now = Date.parse(trace?.now ?? '') || Date.now()
      if (!available || sequence < seq)
        records.clear()
      seq = available ? sequence : 0
      if (available) {
        for (const route of routes) {
          const record = timing(route)
          if (record && isCount(route.id))
            records.set(route.id, record)
        }
      }
      const { names, accountActivity } = accountDetails(accounts, data)
      const finished = collectFinished(records, active, trace?.ids ?? [], now, names)
      const rows = active.map((row) => {
        const record = row.route === undefined
          ? undefined
          : records.get(row.route)
        return activeRow(row, record, now, names.get(record?.accountPin ?? ''))
      })
      return {
        requests,
        processing: requests - waiting,
        waiting,
        accountActivity,
        active: rows,
        finished,
        available,
      }
    },
  }
}
