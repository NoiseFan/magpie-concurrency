<script setup lang="ts">
import type { Usage } from '@/server/types'
import { computed } from 'vue'
import { formatNumber } from '@/dashboard'

const props = defineProps<{ usage: Usage | null }>()
const ttft = computed(() => props.usage?.ttftMs == null
  ? null
  : props.usage.ttftMs / 1000)
const tpot = computed(() => props.usage?.tpotMs ?? null)
</script>

<template>
  <dl class="today" aria-label="今日网关用量">
    <div title="今日已计时请求从发出到收到首个 Token 的平均时间">
      <dt>今日<span>平均</span> TTFT</dt>
      <dd>
        <strong id="ttft">{{ formatNumber(ttft, 2) }}</strong>
        <small v-show="ttft != null">秒</small>
      </dd>
    </div>
    <div title="今日有效解码时间除以对应的输出 Token 数">
      <dt>今日<span>平均</span> TPOT</dt>
      <dd>
        <strong id="tpot">{{ formatNumber(tpot, 2) }}</strong>
        <small v-show="tpot != null">毫秒/Token</small>
      </dd>
    </div>
    <div title="今日经过网关的输入、输出、缓存读取和写入之和">
      <dt>今日 Token 总数</dt>
      <dd><strong id="tokens">{{ formatNumber(usage?.tokens ?? null, 0) }}</strong></dd>
    </div>
  </dl>
</template>
