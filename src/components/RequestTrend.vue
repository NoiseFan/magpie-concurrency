<script setup lang="ts">
import type { Sample } from '@/dashboard'
import { computed } from 'vue'

const props = defineProps<{ samples: Sample[] }>()

const chart = computed(() => {
  const samples = props.samples
  const latest = samples.at(-1)
  if (!latest)
    return null
  const now = latest.now
  const peak = Math.max(...samples.map(sample => sample.processing))
  const max = Math.max(1, peak, ...samples.map(sample => sample.waiting))
  let area = ''

  function line(key: 'processing' | 'waiting') {
    let path = ''
    let last: { x: number, y: number, now: number } | undefined
    for (const sample of samples) {
      const x = 360 - (now - sample.now) * 0.006
      const y = 71 - sample[key] * 64 / max
      if (!last || sample.now - last.now > 2200) {
        path += `M${x} ${y}h0.01`
      }
      else {
        path += `H${x}V${y}`
        if (key === 'processing')
          area += `M${last.x} 71V${last.y}H${x}V71Z`
      }
      last = { x, y, now: sample.now }
    }
    return path
  }

  const processing = line('processing')
  const waiting = samples.some(sample => sample.waiting > 0)
    ? line('waiting')
    : ''
  return { peak, processing, waiting, area }
})
</script>

<template>
  <div class="history">
    <div class="caption">
      <span>最近 60 秒</span>
      <span v-if="chart">处理峰值 {{ chart.peak }}</span>
    </div>
    <svg
      id="chart"
      viewBox="0 0 360 76"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path class="grid" d="M0 7H360M0 39H360M0 71H360" />
      <path id="area" :d="chart?.area" />
      <path
        id="processingLine"
        class="line"
        :d="chart?.processing"
      />
      <path
        id="waitingLine"
        class="line"
        :d="chart?.waiting"
      />
    </svg>
  </div>
</template>
