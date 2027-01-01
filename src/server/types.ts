export interface RequestRow {
  agent: string
  model: string
  provider: string
  account: string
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
  accountActivity: AccountActivity[]
  active: RequestRow[]
  finished: FinishedRow[]
}

export interface AccountActivity {
  label: string
  count: number
}

export interface Usage {
  ttftMs: number | null
  tpotMs: number | null
  tokens: number
}

export interface ConcurrencyLimit {
  limit: number
  inherited: boolean
}

export interface AccountRow {
  pin: string
  provider: string
  label: string
  kind: 'account' | 'key'
  current: ConcurrencyLimit | null
}

export interface GatewayAccount {
  provider: string
  providerName?: string
  id: string
  user?: string
  pin: string
  kind: AccountRow['kind']
  label: string
  on: boolean
}
