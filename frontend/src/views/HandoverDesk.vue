<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  internalReceipt,
  receiveHandover,
  resolveHandover,
  receivingDesks,
  receiveRecount,
  resolveRecount,
  recountReceiptDocument,
  draftProgress,
  type Desk,
  type Handover,
  type RecountTask,
} from '@/handover/ledger'
import { useLedger } from '@/handover/useLedger'
import ReceivedText from '@/components/ReceivedText.vue'

const { ledger, notice, error, run } = useLedger()
const desk = ref<Desk>('早班')
const selectedKey = ref('')
const explanation = ref('')
const conclusion = ref('')

type InboxItem = { key: string; kind: 'handover' | 'recount'; id: string; title: string; state: string; at: string; rack?: string }

const inbox = computed<InboxItem[]>(() => {
  const handoverItems: InboxItem[] = ledger.value.handovers
    .filter(r => r.desk === desk.value)
    .map((h: Handover) => ({
      key: `h:${h.id}`,
      kind: 'handover' as const,
      id: h.id,
      title: `${handoverTitle(h)} · 第 ${h.revision} 版`,
      state: h.state,
      at: h.createdAt,
    }))
  const recountItems: InboxItem[] = ledger.value.recounts
    .filter(r => r.desk === desk.value)
    .map((r: RecountTask) => ({
      key: `r:${r.id}`,
      kind: 'recount' as const,
      id: r.id,
      title: `${r.materialTitle} · ${r.rack}复点`,
      state: r.state,
      at: r.createdAt,
      rack: r.rack,
    }))
  return [...handoverItems, ...recountItems].sort((a, b) => a.at.localeCompare(b.at))
})

const activeHandover = computed<Handover | null>(() =>
  selectedKey.value.startsWith('h:') ? ledger.value.handovers.find(h => h.id === selectedKey.value.slice(2)) ?? null : null)
const activeRecount = computed<RecountTask | null>(() =>
  selectedKey.value.startsWith('r:') ? ledger.value.recounts.find(r => r.id === selectedKey.value.slice(2)) ?? null : null)
const activeMaterial = computed(() => ledger.value.materials.find(m => m.id === activeHandover.value?.materialId) ?? null)
const progress = computed(() => activeHandover.value ? draftProgress(activeHandover.value, activeMaterial.value ?? undefined) : null)
const isSegmented = computed(() => (activeHandover.value?.segments?.length ?? 0) > 0)

function handoverTitle(h: Handover) {
  return ledger.value.materials.find(m => m.id === h.materialId)?.title ?? '已归档材料'
}

function switchDesk() {
  selectedKey.value = ''
  explanation.value = ''
  conclusion.value = ''
}
function selectItem(key: string) {
  selectedKey.value = key
  explanation.value = ''
  conclusion.value = ''
}

function receive() {
  if (run(() => receiveHandover(activeHandover.value!.id), '已领取材料，实收正文按实际到达分段保存')) {
    // 领取后台账已刷新，输入框保留空值
  }
}

function resolveOriginal(next: '已办结' | '已退回') {
  if (run(() => resolveHandover(activeHandover.value!.id, next, explanation.value), '办理结果已登记')) explanation.value = ''
}

async function exportReceipt() {
  const { downloadJson } = await import('@/handover/download')
  run(() => downloadJson('handover-receipt.json', internalReceipt(ledger.value, activeHandover.value!.id)), '内部回执已生成，正文逐字符保留')
}

function claimRecount() {
  run(() => receiveRecount(activeRecount.value!.id), '已领取复点事项，请填写总结论后办结')
}

function resolveRecountAction(next: '已办结' | '已退回') {
  if (run(() => resolveRecount(activeRecount.value!.id, next, conclusion.value), '复点总结论已登记')) conclusion.value = ''
}

async function exportRecountReceipt() {
  const { downloadJson } = await import('@/handover/download')
  const task = activeRecount.value!
  run(() => downloadJson(`recount-${task.rack}-receipt.json`, recountReceiptDocument(ledger.value, task.id)), '复点凭据已生成')
}
</script>

<template>
  <section class="page handover-page desk-page">
    <header class="page-head">
      <div><h2>接班办理</h2><p class="page-desc">领取已核发材料与下游复点事项、核对实收正文，再办结或退回。</p></div>
    </header>

    <p v-if="notice" role="status" class="top-status">{{ notice }}</p>
    <p v-if="error" role="alert" class="error-text top-status">{{ error }}</p>

    <label class="desk-select">值守席
      <select v-model="desk" data-testid="desk-select" @change="switchDesk">
        <option v-for="name in receivingDesks" :key="name" :value="name">{{ name }}</option>
      </select>
    </label>

    <ul class="handover-list inbox-list" data-testid="inbox-list">
      <li v-for="item in inbox" :key="item.key" :data-testid="`inbox-item-${item.kind}`">
        <button
          class="btn inbox-button"
          :class="{ selected: selectedKey === item.key }"
          type="button"
          :data-testid="`open-${item.kind}`"
          @click="selectItem(item.key)"
        >
          <span v-if="item.kind === 'recount'" class="rack-tag" :class="item.rack === '东架' ? 'rack-east' : 'rack-west'">{{ item.rack }}复点</span>
          <span>{{ item.title }}</span>
        </button>
        <span class="state-chip" :data-state="item.state">{{ item.state }}</span>
      </li>
      <li v-if="!inbox.length" class="inbox-empty">这个席位暂无交接或复点待办</li>
    </ul>

    <!-- 原清点交接详情 -->
    <section v-if="activeHandover" class="handover-card detail-card" data-testid="handover-detail" aria-label="本次交接">
      <div class="detail-head">
        <h3>{{ handoverTitle(activeHandover) }} · {{ activeHandover.state }}</h3>
        <span class="state-chip" :data-state="activeHandover.state">{{ activeHandover.state }}</span>
      </div>

      <div v-if="progress" class="progress-strip" data-testid="receive-progress" aria-live="polite">
        <div class="progress-line">
          <strong>当前实收进度</strong>
          <template v-if="isSegmented">
            <span>已到 {{ progress.segmentCount }}/{{ progress.expectedSegments || '?' }} 段</span>
            <span>实际收到 <b data-testid="assembled-chars">{{ progress.assembledLength }}</b> 字符</span>
            <span v-if="progress.fullBodyLength !== undefined" :class="progress.matchesRegisteredFull ? 'ok-text' : 'warn-text'">
              全稿登记 {{ progress.fullBodyLength }} 字符{{ progress.matchesRegisteredFull ? '·拼接一致含末字' : '·尚未拼齐' }}
            </span>
          </template>
          <template v-else>
            <span>整稿一次性实收 · <b>{{ activeHandover.receipt?.body.length ?? 0 }}</b> 字符</span>
          </template>
          <span class="state-tag" :class="progress.complete ? 'tag-ok' : 'tag-wait'">
            {{ progress.complete ? '全稿已齐' : '分段未齐' }}
          </span>
        </div>
        <div v-if="isSegmented" class="progress-bar" aria-hidden="true">
          <i :style="{ width: `${progress.complete ? 100 : Math.min(100, (progress.segmentCount / Math.max(1, progress.expectedSegments)) * 100)}%` }"></i>
        </div>
        <p v-for="m in progress.missing" :key="m.name" class="missing-note" data-testid="missing-segment">
          断在：{{ m.hint }}（缺段不拿相邻文字补）
        </p>
      </div>

      <div class="action-zone" data-testid="action-zone">
        <button v-if="activeHandover.state === '待领取'" type="button" class="btn primary next-action" data-testid="receive-handover" @click="receive">
          领取材料
        </button>

        <template v-if="activeHandover.receipt">
          <div v-if="activeHandover.state === '已领取'" class="resolve-form">
            <label>办理说明
              <input v-model="explanation" maxlength="300" data-testid="resolve-note" placeholder="填写原清点办理说明（1 至 300 字符）" />
            </label>
            <div class="action-row">
              <button type="button" class="btn primary next-action" data-testid="complete-handover" @click="resolveOriginal('已办结')">办结交接</button>
              <button type="button" class="btn" data-testid="return-handover" @click="resolveOriginal('已退回')">退回交接</button>
            </div>
            <p v-if="isSegmented && !progress?.complete" class="gate-hint" data-testid="complete-gate">
              末段尚未到达，全稿未齐：此刻不能办结原清点。
            </p>
          </div>
          <p v-else-if="activeHandover.state === '已办结'" class="done-line" data-testid="handover-done">
            原清点已办结{{ activeHandover.receipt.resolution ? `：${activeHandover.receipt.resolution}` : '' }}
          </p>
          <p v-else-if="activeHandover.state === '已退回'" class="done-line">已退回：{{ activeHandover.receipt.resolution }}</p>

          <button type="button" class="btn" data-testid="download-receipt" @click="exportReceipt">
            下载内部回执（全稿 {{ activeHandover.receipt.body.length }} 字符，逐字符保留）
          </button>
        </template>
      </div>

      <div v-if="isSegmented" class="segment-reader" data-testid="segment-reader">
        <div v-for="s in activeHandover.segments" :key="s.id" class="segment-block" :data-testid="`segment-block-${s.seq}`">
          <div class="segment-heading">
            <span class="rack-tag" :class="s.rack === '东架' ? 'rack-east' : s.rack === '西架' ? 'rack-west' : 'rack-plain'">
              {{ s.name }}{{ s.rack ? ` · ${s.rack}` : '' }}
            </span>
            <span>{{ s.heading }}</span>
            <span>{{ s.chars }} 字符</span>
          </div>
          <ReceivedText :text="s.body" compact :testid="`received-segment-${s.seq}`" :aria-label="`${s.name}实际正文`" />
        </div>
        <div v-for="m in progress?.missing ?? []" :key="`missing-${m.name}`" class="segment-missing" data-testid="segment-missing-block">
          {{ m.hint }} —— 该段目前缺失，不会用相邻段落或全文其它文字顶替。
        </div>
      </div>
      <ReceivedText
        v-else-if="activeHandover.receipt"
        :text="activeHandover.receipt.body"
        testid="received-body"
        aria-label="实收正文"
      />
      <p v-if="activeHandover.receipt?.source" class="source-line">来源 {{ activeHandover.receipt.source.title }} · {{ activeHandover.receipt.source.state }}</p>
    </section>

    <!-- 分架复点事项详情 -->
    <section v-if="activeRecount" class="handover-card detail-card recount-detail" data-testid="recount-detail" aria-label="复点事项">
      <div class="detail-head">
        <h3>{{ activeRecount.materialTitle }} · {{ activeRecount.rack }}复点</h3>
        <span class="rack-tag" :class="activeRecount.rack === '东架' ? 'rack-east' : 'rack-west'">{{ activeRecount.state }}</span>
      </div>

      <div class="progress-strip">
        <div class="progress-line">
          <strong>复点事项</strong>
          <span>编号 {{ activeRecount.code }}</span>
          <span>受理席 {{ activeRecount.desk }}</span>
          <span>凭据：{{ activeRecount.evidence.segmentName }} · {{ activeRecount.evidence.chars }} 字符（发送时快照，不随全稿替换）</span>
        </div>
      </div>

      <div class="action-zone" data-testid="recount-action-zone">
        <button v-if="activeRecount.state === '待领取'" type="button" class="btn primary next-action" data-testid="receive-recount" @click="claimRecount">
          领取{{ activeRecount.rack }}复点
        </button>
        <div v-if="activeRecount.state === '已领取'" class="resolve-form">
          <label>{{ activeRecount.rack }}复点总结论
            <input v-model="conclusion" maxlength="300" data-testid="recount-conclusion-input"
              :placeholder="`写明${activeRecount.rack}复点结论，例如：${activeRecount.rack}复点相符，账实一致`" />
          </label>
          <div class="action-row">
            <button type="button" class="btn primary next-action" data-testid="complete-recount" @click="resolveRecountAction('已办结')">
              办结{{ activeRecount.rack }}复点
            </button>
            <button type="button" class="btn" data-testid="return-recount" @click="resolveRecountAction('已退回')">退回复点</button>
          </div>
        </div>
        <p v-if="activeRecount.state === '已办结'" class="done-line" data-testid="recount-done">
          {{ activeRecount.rack }}复点已办结，总结论：{{ activeRecount.conclusion }}
        </p>
        <p v-else-if="activeRecount.state === '已退回'" class="done-line">复点已退回：{{ activeRecount.conclusion }}</p>
        <button type="button" class="btn" data-testid="download-recount-receipt" @click="exportRecountReceipt">下载{{ activeRecount.rack }}复点凭据</button>
      </div>

      <h4 class="evidence-title">复点依据 · {{ activeRecount.evidence.segmentName }} 原文（实际收到的{{ activeRecount.rack }}分片）</h4>
      <ReceivedText :text="activeRecount.evidence.body" testid="recount-evidence-body" :aria-label="`${activeRecount.rack}复点证据正文`" />
    </section>
  </section>
</template>

<style scoped>
.desk-select { display: grid; gap: .35rem; max-width: 22rem; font-size: 13px; margin-bottom: .6rem; }
.desk-select select { font: inherit; padding: 8px; border: 1px solid #9eafa4; border-radius: 6px; background: #fff; }
.top-status { margin: .2rem 0 .6rem; font-size: 13px; }
.inbox-list { margin: 0 0 .4rem; }
.inbox-button { display: inline-flex; align-items: center; gap: .5rem; text-align: left; max-width: 100%; }
.inbox-button.selected { border-color: var(--brand, #175849); box-shadow: 0 0 0 2px rgb(23 88 73 / 18%); }
.state-chip { font-size: 12px; padding: 2px 9px; border-radius: 999px; background: #eef2f7; color: #50665e; white-space: nowrap; }
.state-chip[data-state='已领取'] { background: #dbe7f5; color: #174a7c; }
.state-chip[data-state='已办结'] { background: #c6f6d5; color: #1b5e21; }
.state-chip[data-state='已退回'] { background: #fed7d7; color: #9b2c2c; }
.inbox-empty { color: var(--muted, #50665e); font-size: 13px; }
.detail-card { display: flex; flex-direction: column; gap: .6rem; margin-top: .5rem; }
.detail-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .4rem .8rem; }
.detail-head h3 { margin: 0; font-size: 17px; }
.progress-strip { display: grid; gap: .4rem; padding: .55rem .7rem; background: #f1f6f2; border: 1px solid var(--border, #cfdbd5); border-radius: .5rem; font-size: 13px; }
.progress-line { display: flex; flex-wrap: wrap; gap: .25rem .7rem; align-items: center; }
.progress-bar { height: 8px; border-radius: 999px; background: #dde7e0; overflow: hidden; }
.progress-bar > i { display: block; height: 100%; background: var(--brand, #175849); border-radius: 999px; transition: width .25s ease; }
.ok-text { color: #1b5e21; }
.warn-text { color: #9a4b00; }
.state-tag { padding: 2px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; }
.tag-ok { background: #c6f6d5; color: #1b5e21; }
.tag-wait { background: #feebc8; color: #9a4b00; }
.missing-note { margin: 0; color: #8a5a17; font-weight: 600; }
.action-zone { display: flex; flex-direction: column; gap: .5rem; align-items: stretch; }
.resolve-form { display: grid; gap: .5rem; }
.resolve-form label { display: grid; gap: .3rem; font-size: 13px; }
.resolve-form input { font: inherit; padding: 8px; border: 1px solid #9eafa4; border-radius: 6px; width: 100%; max-width: 26rem; }
.action-row { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
.gate-hint { margin: 0; color: #9a4b00; font-size: 12.5px; font-weight: 600; }
.done-line { margin: 0; color: #1b5e21; font-size: 13px; }
.segment-reader { display: grid; gap: .6rem; }
.segment-block { border: 1px solid var(--border, #cfdbd5); border-radius: .5rem; padding: .55rem .65rem; background: #fbfdfc; display: grid; gap: .4rem; }
.segment-heading { display: flex; flex-wrap: wrap; gap: .3rem .65rem; align-items: center; font-size: 12px; color: var(--muted, #50665e); }
.segment-missing { border: 1px dashed #c08a3e; background: #fdf6ec; color: #8a5a17; border-radius: .5rem; padding: .6rem .75rem; font-size: 13px; font-weight: 600; }
.source-line { margin: 0; font-size: 12px; color: var(--muted, #50665e); }
.rack-tag { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 12px; font-weight: 700; }
.rack-east { background: #dce9cc; color: #163e32; }
.rack-west { background: #dbe7f5; color: #174a7c; }
.rack-plain { background: #eef2f7; color: #50665e; }
.evidence-title { margin: .2rem 0 0; font-size: 14px; }
@media (max-width: 720px) {
  .detail-head h3 { font-size: 15.5px; }
  .progress-strip { padding: .5rem .6rem; font-size: 12.5px; }
  .btn { min-height: 40px; }
}
</style>
