<script setup lang="ts">
import type { AccountRow } from '@/server/types'
import { computed, ref as deepRef, onUnmounted, shallowRef, watch } from 'vue'
import { readAccounts } from '@/dashboard'

const props = defineProps<{ endpoint: string, visible: boolean }>()
const emit = defineEmits<{ back: [accounts: AccountRow[] | null] }>()
const rows = deepRef<ReturnType<typeof editor>[]>([])
const loading = shallowRef(true)
const failed = shallowRef(false)
const saving = shallowRef('')
const removed = shallowRef('')
const controller = new AbortController()

// Keep the short ID unless two masked identities would look identical.
const identities = computed(() => {
  const counts = new Map<string, number>()
  const parts = rows.value.map(({ provider, kind, pin, label }) => {
    const prefix = `${provider} · ${kind === 'key'
      ? 'API 密钥'
      : '订阅账号'} · ID`
    const suffix = pin.slice(-4)
    const key = `${label} · ${prefix} ${suffix}`
    counts.set(key, (counts.get(key) ?? 0) + 1)
    return { prefix, suffix, key, pin }
  })
  return parts.map(({ prefix, suffix, key, pin }) =>
    `${prefix} ${counts.get(key) === 1
      ? suffix
      : pin}`)
})

function editor(account: AccountRow) {
  const value = account.current && !account.current.inherited
    ? String(account.current.limit)
    : ''
  return {
    ...account,
    value,
    draft: value,
    saved: false,
    error: '',
  }
}

function valid(value: string) {
  return value === '' || (/^\d+$/.test(value) && Number(value) <= 1000)
}

// Returning from Providers must update enabled accounts and inherited limits.
// Keep local edits, but never use an unsaved draft as the effective limit.
async function load(signal: AbortSignal) {
  loading.value = true
  failed.value = false
  try {
    const accounts = await readAccounts(props.endpoint, signal)
    if (signal.aborted)
      return
    const drafts = new Map(rows.value.filter(row => row.draft !== row.value)
      .map(row => [row.pin, row.draft]))
    rows.value = accounts.map((account) => {
      const row = editor(account)
      row.draft = drafts.get(row.pin) ?? row.value
      return row
    })
    removed.value = ''
  }
  catch {
    if (!signal.aborted)
      failed.value = true
  }
  finally {
    if (!signal.aborted)
      loading.value = false
  }
}

function back() {
  const incomplete = loading.value || failed.value || rows.value.some(row => !row.current)
  emit('back', incomplete ? null : rows.value)
}

async function save(row: ReturnType<typeof editor>) {
  if (saving.value || !row.current || !valid(row.draft) || row.draft === row.value)
    return
  saving.value = row.pin
  removed.value = ''
  try {
    const response = await fetch(props.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      signal: AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(12000),
      ]),
      body: JSON.stringify({
        pin: row.pin,
        limit: row.draft === ''
          ? null
          : Number(row.draft),
      }),
    })
    if (response.status === 404) {
      removed.value = `${row.label} 已停用或移除，未保存更改。`
      rows.value = rows.value.filter(item => item.pin !== row.pin)
      return
    }
    if (!response.ok)
      throw new Error()
    const account: AccountRow = await response.json()
    Object.assign(row, editor(account), { saved: true })
  }
  catch {
    row.current = null
    row.error = '未能确认保存结果，请重新进入设置查看。'
  }
  finally {
    saving.value = ''
  }
}

watch(() => props.visible, (visible, _, onCleanup) => {
  if (!visible)
    return
  const request = new AbortController()
  onCleanup(() => request.abort())
  const refresh = () => void load(request.signal)
  if (saving.value)
    onCleanup(watch(saving, refresh, { once: true }))
  else
    refresh()
}, { immediate: true })
onUnmounted(() => controller.abort())
</script>

<template>
  <main class="settings">
    <div class="heading">
      <h2>账号并发设置</h2>
      <button
        type="button"
        :disabled="!!saving"
        @click="back"
      >
        返回监控
      </button>
    </div>
    <p class="hint">
      同一账号的所有模型共用并发上限。可设为 1 到 1000，输入 0 表示不限，清空后保存则沿用供应商设置。
    </p>
    <p
      v-if="removed"
      class="removed"
      role="alert"
    >
      {{ removed }}
    </p>
    <section
      class="list accounts"
      aria-label="已启用的账号"
      :aria-busy="loading"
    >
      <div class="account-toolbar">
        <strong>已启用的账号<span v-if="!loading && !failed"> · {{ rows.length }}</span></strong>
        <span v-if="rows.length && !loading && !failed" class="column">当前上限</span>
        <span v-if="rows.length && !loading && !failed" class="column">新上限</span>
      </div>
      <p
        v-if="loading"
        class="notice"
        role="status"
      >
        正在读取账号设置…
      </p>
      <p
        v-else-if="failed"
        class="notice"
        role="alert"
      >
        无法读取账号，请确认 Magpie 网关可用后重新进入设置。
      </p>
      <p v-else-if="!rows.length" class="notice">
        暂无已启用的账号。请先在 Magpie 的「供应商」中启用账号。
      </p>
      <template v-else>
        <div
          v-for="(row, index) in rows"
          :key="row.pin"
          class="account"
          :aria-label="`${row.label} · ${identities[index]}`"
          role="group"
        >
          <div class="identity">
            <strong>{{ row.label }}</strong>
            <small>{{ identities[index] }}</small>
          </div>
          <template v-if="row.current">
            <div class="limit">
              <strong>{{ row.current.limit || '不限' }}</strong>
              <small>{{ row.current.inherited ? '沿用供应商' : '单独设置' }}</small>
            </div>
            <div class="edit">
              <input
                v-model.trim="row.draft"
                :aria-label="`${row.label} · ${identities[index]} 的并发上限`"
                :aria-invalid="!valid(row.draft)"
                :disabled="!!saving"
                inputmode="numeric"
                placeholder="默认"
                @keydown.enter.prevent="save(row)"
                @input="row.saved = false"
              >
              <button
                type="button"
                :disabled="!!saving || !valid(row.draft) || row.draft === row.value"
                @click="save(row)"
              >
                <span v-if="row.saved" role="status">已保存</span>
                <template v-else>
                  {{ saving === row.pin ? '保存中' : '保存' }}
                </template>
              </button>
            </div>
            <p v-if="!valid(row.draft)" role="alert">
              请输入 0 到 1000 的整数，或留空。
            </p>
          </template>
          <p
            v-else
            class="unavailable"
            role="alert"
          >
            {{ row.error || '暂时无法读取并发上限。' }}
          </p>
        </div>
      </template>
    </section>
  </main>
</template>

<style scoped>
.settings { max-width: 54rem; }
.heading { margin-top: 0; }
.hint, small, .notice { color: var(--muted); }
.hint { margin-bottom: 1.25rem; }
.removed { margin-bottom: 0.75rem; overflow-wrap: anywhere; }
.account-toolbar, .account {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 7rem 5rem 4.25rem;
  align-items: center;
  gap: 6px 8px;
  padding: 1rem 1.25rem;
}
.account-toolbar {
  position: sticky;
  top: 0;
  background: color-mix(in srgb, var(--bg) 55%, var(--card));
  padding-block: 0.625rem;
}
.account-toolbar span { color: var(--muted); font-weight: 400; font-size: 0.75rem; }
.column:nth-child(3) { text-align: center; }
.account { border-top: 1px solid var(--rule); }
.identity { overflow-wrap: anywhere; padding-right: 8px; }
.edit { grid-column: 3 / -1; display: flex; gap: 8px; }
strong { font-weight: 600; font-size: 0.875rem; }
small { display: block; margin-top: 2px; font-size: 0.75rem; }
.limit strong { font-size: 1rem; }
input {
  font: inherit;
  background: var(--card);
  color: inherit;
  border: 1px solid var(--rule);
  border-radius: 8px;
  padding: 5px 8px;
  width: 5rem;
  text-align: center;
}
input:disabled { background: var(--bg); color: var(--muted); }
input:focus-visible { outline: 2px solid var(--run); outline-offset: 1px; }
input[aria-invalid="true"] { border-color: var(--warn); }
button:disabled { cursor: default; color: var(--muted); border-color: var(--rule); }
.edit button { min-width: 4.25rem; justify-content: center; }
.edit button:enabled { background: var(--run); border-color: var(--run); color: var(--card); }
.notice { text-align: center; padding: 3rem 1rem; border-top: 1px solid var(--rule); }
.account [role="status"] { color: var(--run); }
.account p { grid-column: 1 / -1; text-align: right; font-size: 0.75rem; }
.account .unavailable { grid-column: 2 / -1; }
[role="alert"], .account [role="alert"] { color: var(--warn); }
@media (max-width: 34rem) {
  .account-toolbar, .account { padding: 0.75rem; grid-template-columns: minmax(0, 1fr) auto; }
  .column { display: none; }
  .edit { grid-column: 2; }
  .identity { grid-column: 1 / -1; }
  .account .unavailable { grid-column: 1 / -1; text-align: left; }
}
</style>
