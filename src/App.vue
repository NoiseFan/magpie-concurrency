<script setup lang="ts">
import { computed } from 'vue'
import AccountSettings from './components/AccountSettings.vue'
import DailyUsage from './components/DailyUsage.vue'
import RequestList from './components/RequestList.vue'
import RequestTrend from './components/RequestTrend.vue'
import { useDashboard } from './composables/useDashboard'
import { EMPTY_VALUE } from './dashboard'

const props = defineProps<{ endpoint: string }>()
const { paused, status, capacity, snapshot, usage, samples, finished, updated, togglePaused, settingsOpen, pageVisible, showSettings } = useDashboard(props.endpoint)

const clock = new Intl.DateTimeFormat('zh-CN', { timeStyle: 'medium', hourCycle: 'h23' })
const messages = {
  connecting: '正在连接',
  live: '实时刷新',
  error: '连接中断',
}
const rateWait = computed(() => snapshot.value?.active.filter(row => row.phase === 'rpm').length ?? 0)
const accountActivity = computed(() => snapshot.value?.accountActivity ?? [])
</script>

<template>
  <AccountSettings
    v-if="settingsOpen"
    :endpoint="`${endpoint}/accounts`"
    :visible="pageVisible"
    @back="showSettings(false, $event)"
  />
  <main v-else class="dashboard">
    <header class="toolbar">
      <span class="request-count" title="已启用账号的有限并发上限合计">
        <template v-if="capacity?.unlimited">并发不限</template>
        <template v-else>最大 <b id="maximum">{{ capacity?.limit ?? EMPTY_VALUE }}</b> 个请求</template>
      </span>
      <span
        id="status"
        role="status"
        :data-state="paused ? 'paused' : status"
      >
        {{ paused ? '已暂停' : messages[status] }}
      </span>
      <span class="formula">处理中 = 总请求数 − 等待并发名额的请求数</span>
      <div class="controls">
        <button
          id="settings"
          type="button"
          @click="showSettings(true)"
        >
          并发设置
        </button>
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
    </header>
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
      <dl v-if="accountActivity.length !== 1" class="account-activity">
        <dt id="account-activity-label" title="各订阅账号当前占用的并发名额">
          账号并发
        </dt>
        <dd
          id="account-activity"
          aria-labelledby="account-activity-label"
          :tabindex="accountActivity.length ? 0 : undefined"
        >
          <span
            v-for="({ label, count }, index) in accountActivity"
            :key="index"
            class="account-activity-item"
          >
            <span class="account-activity-name" :title="label">{{ label }}</span>
            <strong>{{ count }}</strong>
          </span>
          <span v-if="!accountActivity.length">{{ EMPTY_VALUE }}</span>
        </dd>
      </dl>
    </section>
    <p v-if="rateWait" id="rate">
      处理中有 {{ rateWait }} 个请求在等待速率额度。
    </p>
    <p v-if="snapshot && !snapshot.available" id="timing">
      暂时无法读取路由记录，部分耗时和已完成的请求不可用。
    </p>
    <div class="heading">
      <h2>请求明细</h2>
      <p
        v-if="status === 'error'"
        id="error"
        role="alert"
      >
        暂时无法读取 Magpie 网关，正在自动重试。
      </p>
      <time id="updated" :datetime="updated?.toISOString()">{{ updated ? `${clock.format(updated)} 更新` : '' }}</time>
    </div>
    <RequestList
      :snapshot="snapshot"
      :finished="finished"
      :loading="status === 'connecting'"
    />
  </main>
</template>
