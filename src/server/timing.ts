import type { FinishedRow, RequestRow, Snapshot } from './types.js'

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
  tries?: { queued?: number, start?: string }[]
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
}

export interface GatewayTrace {
  seq?: unknown
  now?: string
  ids?: number[]
  routes?: GatewayRoute[]
}

type RouteTiming = { wait: number, attempt: number, end?: never } | (RequestRow & { end: number })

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

// Keep only display fields. A trace can also contain account, session and prompt data.
function timing(route: GatewayRoute): RouteTiming | null {
  const tries = route.tries ?? []
  const last = tries.at(-1)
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
  }
}

function activeRow(row: ActiveRequest, record: RouteTiming | undefined, now: number): RequestRow {
  const phase = text(row.phase)
  const waiting = phase === 'slot' || phase === 'rpm'
  const item: RequestRow = {
    ...fields(row),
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

function collectFinished(records: Map<number, RouteTiming>, active: ActiveRequest[], retainedIds: number[], now: number) {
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
      const { end, ...row } = item
      finished.push({ ...row, remaining })
    }
  }
  finished.sort((a, b) => b.remaining - a.remaining)
  return finished
}

export function createMonitor() {
  const records = new Map<number, RouteTiming>()
  let seq = 0
  return {
    get seq() { return seq },
    snapshot({ requests, waiting, active }: GatewayCounts, trace: GatewayTrace | null): Snapshot {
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
      const finished = collectFinished(records, active, trace?.ids ?? [], now)
      const rows = active.map(row => activeRow(row, row.route === undefined
        ? undefined
        : records.get(row.route), now))
      return {
        requests,
        processing: requests - waiting,
        waiting,
        active: rows,
        finished,
        available,
      }
    },
  }
}
