import type { AccountRow, ConcurrencyLimit } from './types.js'
import { execFile } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { env } from 'node:process'
import { promisify } from 'node:util'
import { read } from './gateway.js'
import { isCount } from './timing.js'

interface GatewayAccount {
  provider: string
  providerName?: string
  id: string
  user?: string
  pin: string
  kind: AccountRow['kind']
  label: string
  on: boolean
}

const execute = promisify(execFile)

// The gateway includes idle accounts. Its "on" already combines both switches.
async function enabled(gateway: URL, signal?: AbortSignal) {
  const result = await read(new URL('accounts', gateway), signal) as { data: GatewayAccount[] }
  const rows = result.data.filter(row => row.on === true
    && (row.kind === 'account' || row.kind === 'key')
    && typeof row.label === 'string' && typeof row.id === 'string' && row.id
    && typeof row.provider === 'string' && row.provider
    && row.pin === `${row.provider}/${row.id}`)

  // Magpie resolves a login or alias before a stable account ID. A different
  // account (even a disabled one) may be named exactly like this ID.
  return rows.map((row) => {
    const collision = row.kind === 'account' && result.data.some(other =>
      other.provider === row.provider && other.pin !== row.pin
      && [other.user, other.label].some(name => name?.toLowerCase() === row.id.toLowerCase()))
    const ref = collision ? row.user : row.id
    return { ...row, ref }
  })
}

/**
 * Magpie's account-concurrency command reads the setting back after a write.
 * It has no JSON mode. Never infer "unlimited" from an unfamiliar response
 */
function parseLimit(output: string): ConcurrencyLimit {
  const match = / · (?:at most (\d+) at once|no limit at once)(?: \((its own|.+?'s)\))?$/.exec(output.trim())
  if (!match)
    throw new Error('Invalid concurrency response')
  return {
    limit: Number(match[1] ?? 0),
    inherited: match[2] !== 'its own',
  }
}

async function accountLimit(row: GatewayAccount & { ref?: string }, limit?: number | null, signal?: AbortSignal) {
  const exe = env.MAGPIE_EXE
  if (!exe || !isAbsolute(exe))
    throw new Error('Missing Magpie executable')
  if (!row.ref)
    throw new Error('Ambiguous Magpie account')
  const args = [
    'provider',
    'account-concurrency',
    row.provider,
    row.ref,
  ]
  if (limit !== undefined) {
    args.push(limit === null
      ? 'default'
      : String(limit))
  }
  const { stdout } = await execute(exe, args, {
    signal,
    timeout: 5000,
    maxBuffer: 16384,
    env: { ...env, NO_COLOR: '1' },
  })
  return parseLimit(stdout)
}

function display(row: GatewayAccount, current: ConcurrencyLimit | null): AccountRow {
  const at = row.label.indexOf('@')
  const label = at > 0
    ? `${Array.from(row.label.slice(0, at)).slice(0, -1).slice(0, 6).join('')}…${row.label.slice(at)}`
    : row.label
  return {
    pin: row.pin,
    kind: row.kind,
    provider: row.providerName || row.provider,
    label,
    current,
  }
}

interface ListRead {
  controller: AbortController
  readers: number
  changes: Map<string, AccountRow | null>
  result: Promise<AccountRow[]>
}

export function createAccounts(gateway: URL) {
  let writing = false
  let pending: ListRead | undefined

  async function collect(signal: AbortSignal, changes: ListRead['changes']) {
    const rows = await enabled(gateway, signal)
    const result = rows.map(row => display(row, null))
    let next = 0
    async function worker() {
      while (!signal.aborted && next < rows.length) {
        const index = next++
        const row = rows[index]
        if (!changes.has(row.pin))
          result[index].current = await accountLimit(row, undefined, signal).catch(() => null)
      }
    }
    await Promise.all(Array.from({
      length: Math.min(4, rows.length),
    }, worker))
    // A concurrent save supersedes even a CLI read that finishes after the save.
    return result.flatMap(row => changes.has(row.pin)
      ? changes.get(row.pin) ?? []
      : row)
  }

  function startRead(): ListRead {
    const controller = new AbortController()
    const changes: ListRead['changes'] = new Map()
    // Leave time for the partial list to reach the client before its 30s timeout.
    const timer = setTimeout(() => controller.abort(), 20_000)
    const result = collect(controller.signal, changes).finally(() => {
      clearTimeout(timer)
      if (pending?.controller === controller)
        pending = undefined
    })
    return {
      controller,
      changes,
      result,
      readers: 0,
    }
  }

  function list(signal: AbortSignal) {
    const job = pending ??= startRead()
    job.readers++
    const leave = () => {
      if (--job.readers === 0 && job === pending) {
        pending = undefined
        job.controller.abort()
      }
    }
    signal.addEventListener('abort', leave, { once: true })
    return job.result.finally(() => signal.removeEventListener('abort', leave))
  }

  async function save(input: { pin?: unknown, limit?: unknown } | null) {
    if (!input || typeof input.pin !== 'string'
      || (input.limit !== null && (!isCount(input.limit) || input.limit > 1000))) {
      return { status: 400 }
    }
    if (writing)
      return { status: 409 }
    writing = true
    try {
      // Only gateway-supplied arguments reach execFile. Recheck eligibility on every save.
      const row = (await enabled(gateway)).find(row => row.pin === input.pin)
      if (!row) {
        pending?.changes.set(input.pin, null)
        return { status: 404 }
      }
      const current = await accountLimit(row, input.limit)
      if (input.limit === null
        ? !current.inherited
        : current.inherited || current.limit !== input.limit) {
        throw new Error('Concurrency change not confirmed')
      }
      const saved = display(row, current)
      pending?.changes.set(row.pin, saved)
      return { status: 200, row: saved }
    }
    finally {
      writing = false
    }
  }

  return { list, save }
}
