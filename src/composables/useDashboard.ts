import type { Sample } from '@/dashboard'
import type { FinishedRow, Snapshot, Usage } from '@/server/types'
import { onMounted, onUnmounted, shallowRef } from 'vue'

type ConnectionState = 'connecting' | 'live' | 'polling' | 'error'
type ExpiringRow = FinishedRow & { expires: number }

export function useDashboard(endpoint: string) {
  const paused = shallowRef(false)
  const status = shallowRef<ConnectionState>('connecting')
  const snapshot = shallowRef<Snapshot | null>(null)
  const usage = shallowRef<Usage | null>(null)
  const samples = shallowRef<Sample[]>([])
  const finished = shallowRef<ExpiringRow[]>([])
  const updated = shallowRef<Date | null>(null)

  let visible = true
  let stopLive: (() => void) | undefined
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

  function startLive() {
    const session = new AbortController()
    let source: EventSource | undefined
    let retryTimer: number | undefined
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

    async function fallback() {
      if (session.signal.aborted || !source)
        return
      source.close()
      source = undefined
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
        applySnapshot(data, 'polling')
        void refreshUsage()
      }
      catch {
        if (!session.signal.aborted)
          applySnapshot(null, 'error')
      }
      if (!session.signal.aborted)
        retryTimer = window.setTimeout(connect, 1000)
    }

    function connect() {
      const connection = new EventSource(`${endpoint}/events`)
      source = connection
      connection.onmessage = (event) => {
        if (source !== connection)
          return
        let data: Snapshot
        try {
          data = JSON.parse(event.data)
        }
        catch {
          void fallback()
          return
        }
        applySnapshot(data, 'live')
        void refreshUsage()
      }
      connection.onerror = () => {
        if (source === connection)
          void fallback()
      }
    }

    connect()
    const trendTimer = window.setInterval(() => {
      if (snapshot.value)
        addSample(snapshot.value)
    }, 1000)
    return () => {
      session.abort()
      source?.close()
      source = undefined
      window.clearTimeout(retryTimer)
      window.clearInterval(trendTimer)
    }
  }

  function sync() {
    const shouldConnect = !paused.value && visible && !document.hidden
    if (shouldConnect) {
      stopLive ??= startLive()
    }
    else {
      stopLive?.()
      stopLive = undefined
    }
  }

  function togglePaused() {
    paused.value = !paused.value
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
      visible = data.data.visible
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
    stopLive?.()
    window.clearTimeout(expiryTimer)
  })

  return {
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
