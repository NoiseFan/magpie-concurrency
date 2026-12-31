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
async function enabled(gateway: URL) {
  const result = await read(new URL('accounts', gateway)) as { data: GatewayAccount[] }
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

async function accountLimit(row: GatewayAccount & { ref?: string }, limit?: number | null) {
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

export function createAccounts(gateway: URL) {
  let writing = false
  let pending: Promise<AccountRow[]> | undefined

  async function list() {
    const rows = await enabled(gateway)
    const result: AccountRow[] = []
    // Bound the number of CLI processes even for a large account pool.
    for (let i = 0; i < rows.length; i += 4) {
      result.push(...await Promise.all(rows.slice(i, i + 4).map(async row =>
        display(row, await accountLimit(row).catch(() => null)))))
    }
    return result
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
      if (!row)
        return { status: 404 }
      const current = await accountLimit(row, input.limit)
      if (input.limit === null
        ? !current.inherited
        : current.inherited || current.limit !== input.limit) {
        throw new Error('Concurrency change not confirmed')
      }
      return {
        status: 200,
        row: display(row, current),
      }
    }
    finally {
      writing = false
    }
  }

  return {
    list: () => pending ??= list().finally(() => {
      pending = undefined
    }),
    save,
  }
}
