import { createMonitor } from './timing.js'

async function read(url, signal) {
  const timeout = AbortSignal.timeout(2500)
  const response = await fetch(url, {
    signal: signal
      ? AbortSignal.any([signal, timeout])
      : timeout,
    redirect: 'error',
  })
  if (!response.ok)
    throw new Error('Gateway unavailable')
  return response.json()
}

/** Magpie counts cache reads/writes separately from input. Reasoning is already in output */
export async function today(gateway) {
  const usage = await read(new URL('usage?period=today', gateway))
  const { input, output, cache_read, cache_write, ttft_ms, timed, decode_ms, decode_out } = usage
  const valid = n => Number.isSafeInteger(n) && n >= 0
  const average = (total, count) => valid(total) && valid(count) && count > 0
    ? total / count
    : null
  if (![input, output, cache_read, cache_write].every(valid))
    throw new Error('Invalid usage')
  return {
    ttftMs: average(ttft_ms, timed),
    tpotMs: average(decode_ms, decode_out),
    tokens: input + output + cache_read + cache_write,
  }
}

export async function snapshot(gateway, monitor = createMonitor(), signal) {
  const trace = new URL('trace', gateway)
  if (monitor.seq)
    trace.searchParams.set('after', monitor.seq)
  const [counts, timing] = await Promise.all([
    read(gateway, signal),
    read(trace, signal).catch(() => null),
  ])
  return monitor.snapshot(counts, timing)
}

/**
 * Route events wake the display, but only the gateway's concurrency snapshot knows
 * which attempts are queued. Coalesce bursts and reconcile silent phase changes
 */
export async function stream(gateway, res) {
  const monitor = createMonitor()
  const controller = new AbortController()
  const { signal } = controller
  let timer
  let busy = false
  let pending = false
  const stop = () => {
    clearTimeout(timer)
    controller.abort()
    if (!res.writableEnded)
      res.end()
  }
  res.once('close', stop)
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' })
  res.write('retry: 1500\n\n')

  async function update() {
    busy = true
    pending = false
    try {
      const data = await snapshot(gateway, monitor, signal)
      if (signal.aborted)
        return
      if (!res.write(`data: ${JSON.stringify(data)}\n\n`))
        return stop()
      busy = false
      if (pending)
        timer = setTimeout(update, 70)
      else if (data.requests || data.finished.length)
        timer = setTimeout(update, 1000)
    }
    catch {
      stop()
    }
  }

  function wake() {
    if (signal.aborted || pending)
      return
    pending = true
    if (busy)
      return
    clearTimeout(timer)
    timer = setTimeout(update, 70)
  }

  try {
    const { cursor } = await read(new URL('route-events/snapshot', gateway), signal)
    const url = new URL('route-events', gateway)
    url.searchParams.set('after', cursor)
    const events = await fetch(url, { signal, redirect: 'error' })
    if (!events.ok || !events.headers.get('content-type')?.startsWith('text/event-stream'))
      return
    await update()
    // A heartbeat also refreshes idle views. On reset the gateway closes the
    // stream, and the next connection gets a new cursor and a full trace.
    for await (const chunk of events.body) {
      if (chunk.length)
        wake()
    }
  }
  finally {
    stop()
  }
}
