const $ = selector => document.querySelector(selector)
const endpoint = $('meta[name="snapshot"]').content
const phases = new Map([
  ['done', '已完成'], ['failed', '已失败'], ['canceled', '已取消'],
  ['slot', '排队中'], ['rpm', '等待速率额度'], ['upstream', '上游响应中'], ['redact', '脱敏中'],
])
const clock = new Intl.DateTimeFormat('zh-CN', { timeStyle: 'medium', hourCycle: 'h23' })
const samples = []
let paused = false
let visible = true
let timer
let source
let trendTimer
let expiryTimer
let latest
let nextUsage = 0
let usageRequest

function duration(ms) {
  if (ms == null) return '—'
  if (ms === 0) return '0 秒'
  if (ms < 1000) return ms + ' 毫秒'
  if (ms < 60000) return (Math.floor(ms / 100) / 10) + ' 秒'
  return Math.floor(ms / 60000) + ' 分 ' + Math.floor(ms / 1000) % 60 + ' 秒'
}

function drawTrend(now, processing, waiting) {
  samples.push({ now, processing, waiting })
  while (now - samples[0].now > 60000) samples.shift()
  const peak = Math.max(...samples.map(s => s.processing))
  const max = Math.max(1, peak, ...samples.map(s => s.waiting))
  $('#peak').textContent = '处理峰值 ' + peak
  let area = ''
  for (const key of ['processing', 'waiting']) {
    let path = ''
    let last
    for (const sample of samples) {
      const x = 360 - (now - sample.now) * .006
      const y = 71 - sample[key] * 64 / max
      const gap = !last || sample.now - last.now > 2200
      path += gap ? `M${x} ${y}h0.01` : `H${x}V${y}`
      if (key === 'processing' && !gap) area += `M${last.x} 71V${last.y}H${x}V71Z`
      last = { x, y, now: sample.now }
    }
    if (key === 'waiting' && samples.every(s => !s.waiting)) path = ''
    $('#' + key + 'Line').setAttribute('d', path)
  }
  $('#area').setAttribute('d', area)
}

function showRows(data) {
  clearTimeout(expiryTimer)
  const now = performance.now()
  const finished = data?.finished.filter(item => item.expires > now) ?? []
  if (finished.length) {
    const delay = Math.min(...finished.map(item => item.expires - now))
    expiryTimer = setTimeout(() => showRows(data), Math.ceil(delay))
  }
  const active = data?.active ?? []
  const rows = [...active, ...finished]
  $('table').hidden = !rows.length
  $('#empty').hidden = !!rows.length
  $('#empty').textContent = !data ? '等待网关恢复' : data.requests ? '暂无请求明细' : '当前没有请求'
  const body = document.createDocumentFragment()
  const queueIdentified = active.filter(row => row.phase === 'slot').length === data?.waiting
  for (const item of rows) {
    const row = document.createElement('tr')
    const phase = phases.get(item.phase) || (queueIdentified ? '处理中' : '状态未知')
    if (item.expires) row.className = 'finished'
    const waiting = item.phase === 'slot' || item.phase === 'rpm'
    const wait = (waiting && item.waitMs != null ? '≈ ' : '') + duration(item.waitMs)
    for (const value of [item.agent, item.model, item.provider, phase, wait, duration(item.runMs)]) {
      const cell = row.insertCell()
      cell.textContent = value || '—'
      cell.title = cell.textContent
    }
    row.cells[3].dataset.phase = item.phase || (queueIdentified ? 'processing' : '')
    body.append(row)
  }
  $('tbody').replaceChildren(body)
}

function status(state, message) {
  $('#status').dataset.state = state
  $('#status').textContent = message
}

function showUsage(usage) {
  for (const [id, value, digits] of [
    ['ttft', usage?.ttftMs == null ? null : usage.ttftMs / 1000, 2],
    ['tpot', usage?.tpotMs, 2],
    ['tokens', usage?.tokens, 0],
  ]) {
    const el = $('#' + id)
    el.toggleAttribute('data-empty', value == null)
    el.textContent = value == null ? '—' : value.toLocaleString('zh-CN', {
      minimumFractionDigits: digits, maximumFractionDigits: digits,
    })
  }
}

// Read the daily summary independently so a slow usage response cannot delay live rows.
async function refreshUsage() {
  if (usageRequest || Date.now() < nextUsage) return
  const request = new AbortController()
  usageRequest = request
  nextUsage = Date.now() + 5000
  try {
    const response = await fetch(endpoint + '/today', {
      cache: 'no-store', credentials: 'omit',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(4000)]),
    })
    const data = response.ok ? await response.json() : null
    if (!request.signal.aborted) showUsage(data)
  } catch {
    if (!request.signal.aborted) showUsage(null)
  } finally {
    if (usageRequest === request) usageRequest = null
  }
}

function render(data, live = true) {
  latest = data
  $('#timing').hidden = !data || data.available
  for (const key of ['processing', 'waiting']) $('#' + key).textContent = data?.[key] ?? '—'
  $('#total').textContent = data?.requests ?? '—'
  $('#waiting').toggleAttribute('data-busy', data?.waiting > 0)
  $('#error').hidden = !!data
  $('#rate').hidden = true
  if (!data) {
    showUsage(null)
    status('error', '连接中断')
    $('#error').textContent = '暂时无法读取 Magpie 网关，正在自动重试。'
    $('#updated').textContent = ''
    showRows(null)
    return
  }
  refreshUsage()
  status('live', live ? '实时更新' : '每秒刷新')
  const rpm = data.active.filter(row => row.phase === 'rpm').length
  $('#rate').hidden = rpm === 0
  $('#rate').textContent = `处理中有 ${rpm} 个请求在等待速率额度。`
  $('#updated').textContent = clock.format(new Date()) + ' 更新'
  const now = performance.now()
  for (const item of data.finished) item.expires = now + item.remaining
  drawTrend(now, data.processing, data.waiting)
  showRows(data)
}

async function fallback(connection) {
  connection.close()
  try {
    const response = await fetch(endpoint, {
      cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(4000),
    })
    if (source !== connection) return
    if (response.status === 404) return location.reload()
    if (!response.ok) throw new Error('Gateway unavailable')
    const data = await response.json()
    if (source === connection) render(data, false)
  } catch {
    if (source === connection) render(null)
  } finally {
    if (source === connection) timer = setTimeout(connect, 1000)
  }
}

function connect() {
  const connection = new EventSource(endpoint + '/events')
  source = connection
  connection.onmessage = event => {
    if (source === connection) render(JSON.parse(event.data))
  }
  connection.onerror = () => {
    if (source === connection) fallback(connection)
  }
}

function sync() {
  clearTimeout(timer)
  clearInterval(trendTimer)
  usageRequest?.abort()
  usageRequest = null
  nextUsage = 0
  source?.close()
  source = null
  if (paused) status('paused', '已暂停')
  else if (visible && !document.hidden) {
    connect()
    trendTimer = setInterval(() => {
      if (latest) drawTrend(performance.now(), latest.processing, latest.waiting)
    }, 1000)
  }
}

$('#pause').onclick = () => {
  paused = !paused
  $('#pause span').textContent = paused ? '继续' : '暂停'
  $('#glyph').setAttribute('d', paused ? 'M4.5 3L12 8L4.5 13Z' : 'M5.5 3v10M10.5 3v10')
  sync()
}

const root = document.documentElement
root.dataset.theme = location.hash === '#dark' ? 'dark' : 'light'
// The host keeps the sandboxed frame alive briefly after switching pages.
addEventListener('message', ({ source, data }) => {
  if (source !== parent || data?.magpie !== 1) return
  if (data.event === 'theme') root.dataset.theme = data.data.dark ? 'dark' : 'light'
  if (data.event === 'visibility') {
    visible = data.data.visible
    sync()
  }
})
document.addEventListener('visibilitychange', sync)
showUsage(null)
sync()
