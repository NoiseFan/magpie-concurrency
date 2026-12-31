export interface RequestRow {
  agent: string
  model: string
  provider: string
  phase: string
  waitMs: number | null
  runMs: number | null
}

export interface FinishedRow extends RequestRow {
  remaining: number
}

export interface Snapshot {
  requests: number
  processing: number
  waiting: number
  available: boolean
  active: RequestRow[]
  finished: FinishedRow[]
}

export interface Usage {
  ttftMs: number | null
  tpotMs: number | null
  tokens: number
}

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
