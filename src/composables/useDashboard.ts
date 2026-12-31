import type { Sample } from '@/dashboard'
import type { AccountRow, FinishedRow, Snapshot, Usage } from '@/server/types'
import { onMounted, onUnmounted, shallowRef } from 'vue'
import { capacityOf, readAccounts } from '@/dashboard'

type ConnectionState = 'connecting' | 'live' | 'error'
type ExpiringRow = FinishedRow & { expires: number }

export function useDashboard(endpoint: string) {
  const paused = shallowRef(false)
  const settingsOpen = shallowRef(false)
  const status = shallowRef<ConnectionState>('connecting')
  const snapshot = shallowRef<Snapshot | null>(null)
  const capacity = shallowRef<ReturnType<typeof capacityOf>>(null)
  const usage = shallowRef<Usage | null>(null)
  const samples = shallowRef<Sample[]>([])
  const finished = shallowRef<ExpiringRow[]>([])
  const updated = shallowRef<Date | null>(null)

  let nextCapacity = 0
  const pageVisible = shallowRef(!document.hidden)
  let hostVisible = true
  let capacityRequest: AbortController | undefined
  let stopPolling: (() => void) | undefined
  let expiryTimer: number | undefined

  function addSample(data: Snapshot) {
    const now = performance.now()
    samples.value = [
      ...samples.value.filter(sample => now - sample.now <= 60_000),
      { now, processing: data.processing, waiting: data.waiting },
    ]
  }

  function scheduleExpiry() {
    window.clearTimeout(expiryTimer)
    const now = performance.now()
    finished.value = finished.value.filter(row => row.expires > now)
    if (finished.value.length) {
      const expires = Math.min(...finished.value.map(row => row.expires))
      expiryTimer = window.setTimeout(scheduleExpiry, Math.ceil(expires - now))
    }
  }

  function applySnapshot(data: Snapshot | null, state: ConnectionState) {
    snapshot.value = data
    status.value = state
    updated.value = data
      ? new Date()
      : null
    const now = performance.now()
    finished.value = data?.finished.map(row => ({ ...row, expires: now + row.remaining })) ?? []
    scheduleExpiry()
    if (data)
      addSample(data)
    else usage.value = null
  }

  function updateCapacity(accounts: AccountRow[] | null) {
    capacity.value = accounts && capacityOf(accounts)
    nextCapacity = Date.now() + (capacity.value ? 60_000 : 10_000)
  }

  function cancelCapacity() {
    capacityRequest?.abort()
    capacityRequest = undefined
  }

  // Account settings may change in Providers while request polling is paused.
  async function refreshCapacity() {
    if (capacityRequest || Date.now() < nextCapacity)
      return
    const request = new AbortController()
    capacityRequest = request
    try {
      const accounts = await readAccounts(`${endpoint}/accounts`, request.signal)
      if (!request.signal.aborted)
        updateCapacity(accounts)
    }
    catch {
      if (!request.signal.aborted)
        updateCapacity(null)
    }
    finally {
      if (capacityRequest === request)
        capacityRequest = undefined
    }
  }

  function startPolling() {
    const session = new AbortController()
    let pollTimer: number | undefined
    let usagePending = false
    let nextUsage = 0

    const read = (path: string) => fetch(path, {
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.any([
        session.signal,
        AbortSignal.timeout(4000),
      ]),
    })

    // A slow daily summary must not delay the live list.
    async function refreshUsage() {
      if (usagePending || Date.now() < nextUsage)
        return
      usagePending = true
      nextUsage = Date.now() + 5000
      try {
        const response = await read(`${endpoint}/today`)
        const data: Usage | null = response.ok
          ? await response.json()
          : null
        if (!session.signal.aborted && snapshot.value)
          usage.value = data
      }
      catch {
        if (!session.signal.aborted)
          usage.value = null
      }
      finally {
        usagePending = false
      }
    }

    async function poll() {
      try {
        const response = await read(endpoint)
        if (session.signal.aborted)
          return
        if (response.status === 404) {
          location.reload()
          return
        }
        if (!response.ok)
          throw new Error('Gateway unavailable')
        const data: Snapshot = await response.json()
        if (session.signal.aborted)
          return
        applySnapshot(data, 'live')
        void refreshUsage()
        void refreshCapacity()
      }
      catch {
        if (!session.signal.aborted)
          applySnapshot(null, 'error')
      }
      if (!session.signal.aborted)
        pollTimer = window.setTimeout(poll, 1000)
    }

    void poll()
    return () => {
      session.abort()
      window.clearTimeout(pollTimer)
    }
  }

  function sync() {
    const visible = hostVisible && !document.hidden
    const returning = visible && !pageVisible.value
    pageVisible.value = visible
    const monitoring = visible && !settingsOpen.value
    if (monitoring && !paused.value) {
      stopPolling ??= startPolling()
    }
    else {
      stopPolling?.()
      stopPolling = undefined
    }
    if (!monitoring) {
      cancelCapacity()
    }
    else if (returning) {
      nextCapacity = 0
      void refreshCapacity()
    }
  }

  function togglePaused() {
    paused.value = !paused.value
    sync()
  }

  function showSettings(open: boolean, accounts?: AccountRow[] | null) {
    if (accounts !== undefined) {
      updateCapacity(accounts)
      if (!accounts)
        nextCapacity = 0
    }
    settingsOpen.value = open
    sync()
  }

  function setTheme(dark: boolean) {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  }

  // Magpie hides its frame when switching pages without always hiding its document.
  function onHostMessage({ source, data }: MessageEvent) {
    if (source !== window.parent || data?.magpie !== 1)
      return
    if (data.event === 'theme' && typeof data.data?.dark === 'boolean')
      setTheme(data.data.dark)
    if (data.event === 'visibility' && typeof data.data?.visible === 'boolean') {
      hostVisible = data.data.visible
      sync()
    }
  }

  onMounted(() => {
    setTheme(location.hash === '#dark')
    window.addEventListener('message', onHostMessage)
    document.addEventListener('visibilitychange', sync)
    sync()
  })
  onUnmounted(() => {
    window.removeEventListener('message', onHostMessage)
    document.removeEventListener('visibilitychange', sync)
    stopPolling?.()
    cancelCapacity()
    window.clearTimeout(expiryTimer)
  })

  return {
    pageVisible,
    capacity,
    settingsOpen,
    showSettings,
    paused,
    status,
    snapshot,
    usage,
    samples,
    finished,
    updated,
    togglePaused,
  }
}
