import type { AccountRow } from './server/types'

export interface Sample {
  now: number
  processing: number
  waiting: number
}

export const EMPTY_VALUE = '\u2014'

export function formatDuration(ms: number | null) {
  if (ms == null)
    return EMPTY_VALUE
  if (ms === 0)
    return '0 秒'
  if (ms < 1000)
    return `${ms} 毫秒`
  if (ms < 60000)
    return `${Math.floor(ms / 100) / 10} 秒`
  return `${Math.floor(ms / 60000)} 分 ${Math.floor(ms / 1000) % 60} 秒`
}

export function formatNumber(value: number | null, digits: number) {
  return value?.toLocaleString('zh-CN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }) ?? EMPTY_VALUE
}

export async function readAccounts(endpoint: string, signal: AbortSignal): Promise<AccountRow[]> {
  const response = await fetch(endpoint, {
    cache: 'no-store',
    credentials: 'omit',
    signal: AbortSignal.any([
      signal,
      AbortSignal.timeout(30000),
    ]),
  })
  if (!response.ok)
    throw new Error('Account limits unavailable')
  return response.json()
}

export function capacityOf(accounts: AccountRow[]) {
  let limit = 0
  for (const { current } of accounts) {
    if (!current)
      return null
    limit += current.limit
  }
  return { limit, unlimited: accounts.length > 0 && limit === 0 }
}
