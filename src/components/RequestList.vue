<script setup lang="ts">
import type { FinishedRow, Snapshot } from '@/server/types'
import { computed } from 'vue'
import { EMPTY_VALUE, formatDuration } from '@/dashboard'

const props = defineProps<{ snapshot: Snapshot | null, finished: FinishedRow[], loading: boolean }>()

const phases = new Map([
  ['done', '已完成'],
  ['failed', '已失败'],
  ['canceled', '已取消'],
  ['slot', '排队中'],
  ['rpm', '等待速率额度'],
  ['upstream', '上游响应中'],
  ['redact', '脱敏中'],
])

const rows = computed(() => {
  const active = props.snapshot?.active ?? []
  const queueIdentified = active.filter(row => row.phase === 'slot').length === props.snapshot?.waiting
  return [
    ...active,
    ...props.finished,
  ].map((row) => {
    const waiting = row.phase === 'slot' || row.phase === 'rpm'
    const phase = phases.get(row.phase) ?? (queueIdentified ? '处理中' : '状态未知')
    const estimate = waiting && row.waitMs != null
      ? '≈ '
      : ''
    return {
      finished: 'remaining' in row,
      phase: row.phase || (queueIdentified ? 'processing' : ''),
      cells: [
        row.agent || EMPTY_VALUE,
        row.model || EMPTY_VALUE,
        row.account || EMPTY_VALUE,
        row.provider || EMPTY_VALUE,
        phase,
        estimate + formatDuration(row.waitMs),
        formatDuration(row.runMs),
      ],
    }
  })
})

const empty = computed(() => {
  if (props.loading)
    return '正在获取请求…'
  if (!props.snapshot)
    return '等待网关恢复'
  return props.snapshot.requests ? '暂无请求明细' : '当前没有请求'
})
</script>

<template>
  <section
    class="list"
    aria-label="请求明细"
    tabindex="0"
  >
    <table v-show="rows.length">
      <thead>
        <tr>
          <th>来源</th>
          <th>模型</th>
          <th>账号</th>
          <th>提供商</th>
          <th>状态</th>
          <th title="等待并发名额和速率额度的时间">
            等待时间
          </th>
          <th title="总耗时减去等待时间">
            实际消耗时间
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="(row, index) in rows"
          :key="index"
          :class="{ finished: row.finished }"
        >
          <td
            v-for="(cell, column) in row.cells"
            :key="column"
            :title="cell"
            :data-phase="column === 4 ? row.phase : null"
          >
            {{ cell }}
          </td>
        </tr>
      </tbody>
    </table>
    <p v-show="!rows.length" id="empty">
      {{ empty }}
    </p>
  </section>
</template>
