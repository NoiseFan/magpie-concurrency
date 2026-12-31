<script setup lang="ts">
import { computed } from 'vue'
import DailyUsage from './components/DailyUsage.vue'
import RequestList from './components/RequestList.vue'
import RequestTrend from './components/RequestTrend.vue'
import { useDashboard } from './composables/useDashboard'
import { EMPTY_VALUE } from './dashboard'

const props = defineProps<{ endpoint: string }>()
const { paused, status, snapshot, usage, samples, finished, updated, togglePaused } = useDashboard(props.endpoint)

const clock = new Intl.DateTimeFormat('zh-CN', { timeStyle: 'medium', hourCycle: 'h23' })
const messages = {
  connecting: '正在连接',
  live: '实时更新',
  polling: '每秒刷新',
  error: '连接中断',
}
const state = computed(() => {
  if (paused.value)
    return 'paused'
  return status.value === 'polling'
    ? 'live'
    : status.value
})
const rateWait = computed(() => snapshot.value?.active.filter(row => row.phase === 'rpm').length ?? 0)
</script>

<template>
  <main>
    <p
      v-if="status === 'error'"
      id="error"
      role="alert"
    >
      暂时无法读取 Magpie 网关，正在自动重试。
    </p>
    <section class="overview" aria-label="当前请求">
      <div class="metrics">
        <div class="metric running">
          <span>处理中</span>
          <strong id="processing">{{ snapshot?.processing ?? EMPTY_VALUE }}</strong>
        </div>
        <div class="metric queued">
          <span>排队中</span>
          <strong id="waiting" :data-busy="snapshot?.waiting ? '' : null">{{ snapshot?.waiting ?? EMPTY_VALUE }}</strong>
        </div>
      </div>
      <RequestTrend :samples="samples" />
      <DailyUsage :usage="usage" />
      <footer>
        <span>共 <b id="total">{{ snapshot?.requests ?? EMPTY_VALUE }}</b> 个请求</span>
        <span class="formula">处理中 = 总请求数 − 等待并发名额的请求数</span>
        <div class="controls">
          <span
            id="status"
            role="status"
            :data-state="state"
          >
            {{ paused ? '已暂停' : messages[status] }}
          </span>
          <button
            id="pause"
            type="button"
            @click="togglePaused"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path :d="paused ? 'M4.5 3L12 8L4.5 13Z' : 'M5.5 3v10M10.5 3v10'" />
            </svg>
            <span>{{ paused ? '继续' : '暂停' }}</span>
          </button>
        </div>
      </footer>
    </section>
    <p v-if="rateWait" id="rate">
      处理中有 {{ rateWait }} 个请求在等待速率额度。
    </p>
    <p v-if="snapshot && !snapshot.available" id="timing">
      暂时无法读取路由记录，部分耗时和已完成的请求不可用。
    </p>
    <div class="heading">
      <h2>请求明细</h2>
      <time id="updated" :datetime="updated?.toISOString()">{{ updated ? `${clock.format(updated)} 更新` : '' }}</time>
    </div>
    <RequestList
      :snapshot="snapshot"
      :finished="finished"
      :loading="status === 'connecting'"
    />
  </main>
</template>
