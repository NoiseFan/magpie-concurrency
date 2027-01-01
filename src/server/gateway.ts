import type { GatewayCounts, GatewayTrace } from './timing.js'
import type { GatewayAccount, Usage } from './types.js'
import { createMonitor, isCount } from './timing.js'

interface GatewayUsage {
  input?: unknown
  output?: unknown
  cache_read?: unknown
  cache_write?: unknown
  ttft_ms?: unknown
  timed?: unknown
  decode_ms?: unknown
  decode_out?: unknown
}

export async function read(url: URL, signal?: AbortSignal): Promise<unknown> {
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

export async function readGatewayAccounts(gateway: URL, signal?: AbortSignal): Promise<GatewayAccount[]> {
  const result = await read(new URL('accounts', gateway), signal) as { data?: GatewayAccount[] } | null
  if (!Array.isArray(result?.data))
    throw new TypeError('Invalid accounts')
  return result.data.filter(row => row && typeof row.pin === 'string')
}

/** Magpie counts cache reads/writes separately from input. Reasoning is already in output */
export async function today(gateway: URL): Promise<Usage> {
  const usage = await read(new URL('usage?period=today', gateway)) as GatewayUsage
  const { input, output, cache_read, cache_write, ttft_ms, timed, decode_ms, decode_out } = usage
  const average = (total: unknown, count: unknown) => isCount(total) && isCount(count) && count > 0
    ? total / count
    : null
  if (!isCount(input) || !isCount(output) || !isCount(cache_read) || !isCount(cache_write))
    throw new Error('Invalid usage')
  return {
    ttftMs: average(ttft_ms, timed),
    tpotMs: average(decode_ms, decode_out),
    tokens: input + output + cache_read + cache_write,
  }
}

export function createSnapshotReader(gateway: URL) {
  const monitor = createMonitor()
  let pending: ReturnType<typeof snapshot> | undefined

  async function snapshot() {
    const trace = new URL('trace', gateway)
    if (monitor.seq)
      trace.searchParams.set('after', String(monitor.seq))
    const [counts, timing, accounts] = await Promise.all([
      read(gateway),
      read(trace).catch(() => null),
      readGatewayAccounts(gateway).catch(() => []),
    ])
    return monitor.snapshot(counts as GatewayCounts, timing as GatewayTrace | null, accounts)
  }

  // Concurrent reads share one update of the trace cursor.
  return () => pending ??= snapshot().finally(() => {
    pending = undefined
  })
}
