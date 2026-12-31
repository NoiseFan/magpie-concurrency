const count = value => Number.isSafeInteger(value) && value >= 0
function text(value) {
  return typeof value === 'string'
    ? value
    : ''
}
function fields(row) {
  return {
    agent: text(row.agent),
    model: text(row.model),
    provider: text(row.provider),
  }
}

// Keep only display fields. A trace can also contain account, session and prompt data.
function timing(route) {
  const tries = route.tries ?? []
  const last = tries.at(-1)
  // route.queued can repeat the answering try. Previous tries may also have queued.
  const earlier = tries.slice(0, -1).reduce((sum, item) => sum + (item.queued ?? 0), 0)
  const wait = earlier + (last?.queued ?? route.queued ?? 0)
  const start = Date.parse(route.time)
  const ms = route.ms ?? 0
  if (!count(wait) || !count(ms) || !Number.isFinite(start))
    return null
  if (!route.done) {
    return {
      wait,
      attempt: Date.parse(last?.start),
    }
  }
  const phase = route.canceled || route.status === 499
    ? 'canceled'
    : route.error || route.status >= 400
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

function activeRow(row, record, now) {
  const phase = text(row.phase)
  const waiting = phase === 'slot' || phase === 'rpm'
  const item = {
    ...fields(row),
    phase,
    waitMs: null,
    runMs: null,
  }
  if (!count(row.ms))
    return item
  if (record?.end !== undefined)
    return { ...item, waitMs: record.waitMs, runMs: record.runMs }
  if (waiting) {
    // The running try reports its final queue time only once it gets a slot.
    const elapsed = Number.isFinite(record?.attempt)
      ? now - record.attempt
      : row.ms
    item.waitMs = Math.min(row.ms, (record?.wait ?? 0) + Math.max(0, elapsed))
  }
  else if (record) {
    item.waitMs = Math.min(row.ms, record.wait)
    item.runMs = row.ms - item.waitMs
  }
  return item
}

function collectFinished(records, active, retainedIds, now) {
  const activeIds = new Set(active.map(row => row.route))
  const finished = []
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
  const records = new Map()
  let seq = 0
  return {
    get seq() { return seq },
    snapshot({ requests, waiting, active }, trace) {
      if (!count(requests) || !count(waiting) || waiting > requests || !Array.isArray(active)) {
        throw new Error('Invalid snapshot')
      }
      const available = Array.isArray(trace?.routes) && count(trace.seq)
      const now = Date.parse(trace?.now) || Date.now()
      if (!available || trace.seq < seq)
        records.clear()
      seq = available ? trace.seq : 0
      if (available) {
        for (const route of trace.routes) {
          const record = timing(route)
          if (record && count(route.id))
            records.set(route.id, record)
        }
      }
      const finished = collectFinished(records, active, trace?.ids ?? [], now)
      const rows = active.map(row => activeRow(row, records.get(row.route), now))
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
