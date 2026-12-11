<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  deliverSegment,
  dispatchPendingRecounts,
  dispatchRecount,
  draftProgress,
  recountsForHandover,
  resubmitSegment,
  receivingDesks,
  racks,
  type Desk,
  type Handover,
  type Rack,
} from '@/handover/ledger'
import { useLedger } from '@/handover/useLedger'
import ReceivedText from '@/components/ReceivedText.vue'

const props = defineProps<{ materialId?: string }>()
const emit = defineEmits<{ changed: [] }>()

const { ledger, notice, error, run } = useLedger()

const handoverId = defineModel<string>('handoverId', { default: '' })
const segmentKind = ref<'east-first' | 'west-last' | 'plain'>('east-first')
const segmentBody = ref('')
const recountDesk = ref<Desk>('下游值守席')

const handovers = computed<Handover[]>(() =>
  ledger.value.handovers
    .filter(h => !props.materialId || h.materialId === props.materialId)
    .slice()
    // 续查时默认落在最近一笔原办理上。
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
)
const active = computed(() => ledger.value.handovers.find(h => h.id === handoverId.value) ?? null)
const activeMaterial = computed(() => ledger.value.materials.find(m => m.id === active.value?.materialId) ?? null)
const progress = computed(() => active.value ? draftProgress(active.value, activeMaterial.value ?? undefined) : null)
const recounts = computed(() => active.value ? recountsForHandover(ledger.value, active.value.id) : [])

watch(
  () => handovers.value.map(h => h.id).join('|'),
  () => {
    if (!handovers.value.some(h => h.id === handoverId.value)) handoverId.value = handovers.value[0]?.id ?? ''
  },
  { immediate: true },
)

function materialTitle(h: Handover) {
  return ledger.value.materials.find(m => m.id === h.materialId)?.title ?? '已归档材料'
}
function hasRackSegment(rack: Rack) {
  return (active.value?.segments ?? []).some(s => s.rack === rack || s.heading.includes(rack))
}
function activeRackRecount(rack: Rack) {
  return recounts.value.find(r => r.rack === rack && r.state !== '已退回')
}

type SegmentKind = 'east-first' | 'west-last' | 'plain'
const kindMap: Record<SegmentKind, { name: string; rack: Rack | null; final: boolean; heading: string; expectedSegmentCount: number }> = {
  'east-first': { name: '首段', rack: '东架', final: false, heading: '东架清单', expectedSegmentCount: 2 },
  'west-last': { name: '末段', rack: '西架', final: true, heading: '西架结果', expectedSegmentCount: 2 },
  plain: { name: '', rack: null, final: false, heading: '', expectedSegmentCount: 2 },
}

function deliver(kindOverride?: SegmentKind) {
  if (!active.value) return
  const kind = kindOverride ?? segmentKind.value
  if (kindOverride) segmentKind.value = kindOverride
  const mapping = kindMap[kind]
  const result = run(
    () => deliverSegment(active.value!.id, { body: segmentBody.value, ...mapping }),
    '',
  )
  if (result) {
    notice.value = result.duplicated
      ? `同一段重复提交：已按内容指纹幂等忽略，仍为 ${result.segmentCount} 段`
      : `已送达${result.segment.name}（${result.segment.chars} 字符），当前 ${result.segmentCount} 段${result.complete ? '，全稿已齐' : '，仍有缺段'}`
    segmentBody.value = ''
    emit('changed')
  }
}

function repeatSegment(segmentId: string) {
  const result = run(() => resubmitSegment(active.value!.id, segmentId), '')
  if (result) {
    notice.value = '重复提交同一段：内容一致，未追加新分段、未重复记账'
    emit('changed')
  }
}

function sendRack(rack: Rack) {
  const result = run(() => dispatchRecount(active.value!.id, rack, recountDesk.value), '')
  if (result) {
    notice.value = result.created
      ? `已向「${recountDesk.value}」发送真正可办理的${rack}复点事项`
      : `${rack}复点此前已发送（状态：${result.task.state}），不能另发一笔`
    emit('changed')
  }
}

function sendPending() {
  const result = run(() => dispatchPendingRecounts(active.value!.id, recountDesk.value), '')
  if (result) {
    notice.value = result.created.length
      ? `已送交仍欠复点：${result.created.map(t => t.rack).join('、')}；已办架别不重发`
      : '当前没有仍欠且可发送的复点（缺段或已办的架别均跳过）'
    emit('changed')
  }
}
</script>

<template>
  <section class="original-panel handover-card" data-testid="original-handover-panel" aria-label="原办理续查">
    <h3>原办理 · 分段实收与分架复点</h3>
    <p class="panel-hint">
      同一笔清点稿按段到达：已到分片按实际段落阅读，未到的段明确标缺，不用相邻文字补。
      复点按架别发给下游值守席，东架已实际办结后不会另发第二笔。
    </p>

    <label class="panel-field">原办理交接
      <select v-model="handoverId" data-testid="original-handover-select">
        <option v-for="h in handovers" :key="h.id" :value="h.id">
          {{ materialTitle(h) }} · 第 {{ h.revision }} 版 · {{ h.desk }} · {{ h.state }}
        </option>
        <option v-if="!handovers.length" value="">暂无送交记录（请先核发并送交接班席）</option>
      </select>
    </label>

    <template v-if="active && progress">
      <div class="progress-strip" data-testid="receive-progress" aria-live="polite">
        <div class="progress-line">
          <strong>实收进度</strong>
          <span>已到 {{ progress.segmentCount }}/{{ progress.expectedSegments || '?' }} 段</span>
          <span>实际拼接收 <b data-testid="assembled-chars">{{ progress.assembledLength }}</b> 字符</span>
          <span v-if="progress.fullBodyLength !== undefined" :class="progress.matchesRegisteredFull ? 'ok-text' : 'warn-text'">
            登记全稿 {{ progress.fullBodyLength }} 字符{{ progress.matchesRegisteredFull ? '，拼接完全一致（含末字）' : '，拼接长度尚不一致' }}
          </span>
          <span class="state-tag" :class="progress.complete ? 'tag-ok' : 'tag-wait'">
            {{ progress.complete ? '全稿已齐，可办结原清点' : '全稿未齐，不能办结' }}
          </span>
        </div>
        <div class="progress-bar" aria-hidden="true">
          <i :style="{ width: `${progress.complete ? 100 : Math.min(100, (progress.segmentCount / Math.max(1, progress.expectedSegments)) * 100)}%` }"></i>
        </div>
        <p v-for="m in progress.missing" :key="m.name" class="missing-note" data-testid="missing-segment">
          缺段：{{ m.hint }}
        </p>
      </div>

      <ul class="segment-rows" data-testid="segment-list">
        <li v-for="s in active.segments ?? []" :key="s.id" class="segment-row">
          <div class="segment-meta">
            <span class="rack-tag" :class="s.rack === '东架' ? 'rack-east' : s.rack === '西架' ? 'rack-west' : 'rack-plain'">
              {{ s.name }}{{ s.rack ? ` · ${s.rack}` : '' }}
            </span>
            <span>{{ s.heading }}</span>
            <span>{{ s.chars }} 字符</span>
            <span v-if="s.submitCount > 1" class="repeat-count">重复提交 {{ s.submitCount - 1 }} 次已忽略</span>
            <button type="button" class="btn btn-small" data-testid="resubmit-segment" @click="repeatSegment(s.id)">重复提交此段</button>
          </div>
          <details class="segment-detail">
            <summary>查看本段实际原文</summary>
            <ReceivedText :text="s.body" compact :testid="`segment-body-view-${s.seq}`" aria-label="分段原文" />
          </details>
        </li>
        <li v-if="!(active.segments ?? []).length" class="segment-empty">还没有分段实际到达。</li>
      </ul>

      <form class="segment-form" @submit.prevent="deliver()" data-testid="segment-form">
        <label class="panel-field">本段段别
          <select v-model="segmentKind" data-testid="segment-kind">
            <option value="east-first">首段 · 东架清单（先到）</option>
            <option value="west-last">末段 · 西架结果（补到后全稿齐）</option>
            <option value="plain">普通分段（不标记末段）</option>
          </select>
        </label>
        <label class="panel-field">本段实际正文
          <textarea v-model="segmentBody" data-testid="segment-body" rows="5" placeholder="粘贴或输入本段原文；两段拼接须等于 60001 字符的原清点稿"></textarea>
        </label>
        <div class="action-row segment-actions">
          <button type="button" class="btn" data-testid="deliver-east-segment" @click="deliver('east-first')">送达首段 · 东架</button>
          <button type="button" class="btn" data-testid="deliver-west-segment" @click="deliver('west-last')">送达末段 · 西架</button>
          <button type="submit" class="btn primary" data-testid="deliver-segment">按所选段别送达</button>
          <span class="form-hint">重复提交同一段会按内容幂等忽略；缺段不补相邻文字</span>
        </div>
      </form>

      <div class="recount-panel" data-testid="recount-panel">
        <h4>向下游值守席送交分架复点</h4>
        <label class="panel-field recount-desk">复点受理席
          <select v-model="recountDesk" data-testid="recount-desk-select">
            <option v-for="name in receivingDesks" :key="name" :value="name">{{ name }}</option>
          </select>
        </label>
        <div class="action-row">
          <button type="button" class="btn" data-testid="send-east-recount" @click="sendRack('东架')">发送东架复点</button>
          <button type="button" class="btn" data-testid="send-west-recount" @click="sendRack('西架')">发送西架复点</button>
          <button type="button" class="btn primary" data-testid="send-pending-recounts" @click="sendPending">送交仍欠的复点</button>
        </div>
        <ul class="recount-list" data-testid="recount-list">
          <li v-for="r in recounts" :key="r.id" class="recount-row">
            <span class="rack-tag" :class="r.rack === '东架' ? 'rack-east' : 'rack-west'">{{ r.rack }}复点</span>
            <span>{{ r.desk }}</span>
            <span>{{ r.state }}</span>
            <span v-if="r.conclusion" class="recount-conclusion">总结论：{{ r.conclusion }}</span>
            <span class="recount-evidence">凭据 {{ r.evidence.segmentName }} · {{ r.evidence.chars }} 字符</span>
          </li>
          <li v-if="!recounts.length" class="segment-empty">尚未发送任何分架复点；等待齐稿一起交时，值守席此刻没有东架待领事项。</li>
        </ul>
      </div>
    </template>

    <p v-if="notice" class="inline-notice" role="status">{{ notice }}</p>
    <p v-if="error" class="error-text" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.original-panel { margin-top: 1rem; }
.panel-hint { color: var(--muted, #50665e); font-size: 13px; margin: 0 0 .75rem; }
.panel-field { display: grid; gap: .3rem; font-size: 13px; margin-bottom: .6rem; max-width: 42rem; }
.panel-field select, .panel-field textarea { font: inherit; border: 1px solid #9eafa4; border-radius: 6px; padding: 8px; width: 100%; }
.progress-strip { display: grid; gap: .4rem; padding: .6rem .75rem; background: #f1f6f2; border: 1px solid var(--border, #cfdbd5); border-radius: .5rem; font-size: 13px; margin-bottom: .75rem; }
.progress-line { display: flex; flex-wrap: wrap; gap: .3rem .8rem; align-items: center; }
.progress-bar { height: 8px; border-radius: 999px; background: #dde7e0; overflow: hidden; }
.progress-bar > i { display: block; height: 100%; background: var(--brand, #175849); border-radius: 999px; transition: width .25s ease; }
.ok-text { color: #1b5e21; }
.warn-text { color: #9a4b00; }
.state-tag { padding: 2px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; }
.tag-ok { background: #c6f6d5; color: #1b5e21; }
.tag-wait { background: #feebc8; color: #9a4b00; }
.missing-note { margin: 0; color: #8a5a17; font-weight: 600; }
.segment-rows, .recount-list { list-style: none; padding: 0; margin: 0 0 .75rem; display: grid; gap: .45rem; }
.segment-row, .recount-row { border: 1px solid var(--border, #cfdbd5); border-radius: .5rem; padding: .55rem .7rem; background: #fff; display: grid; gap: .35rem; }
.segment-meta { display: flex; flex-wrap: wrap; gap: .35rem .7rem; align-items: center; font-size: 13px; }
.segment-detail summary { cursor: pointer; font-size: 13px; color: var(--brand, #175849); }
.segment-empty { color: var(--muted, #50665e); font-size: 13px; }
.repeat-count { color: #9a4b00; font-size: 12px; }
.rack-tag { display: inline-block; justify-self: start; width: fit-content; padding: 2px 9px; border-radius: 999px; font-size: 12px; font-weight: 700; }
.rack-east { background: #dce9cc; color: #163e32; }
.rack-west { background: #dbe7f5; color: #174a7c; }
.rack-plain { background: #eef2f7; color: #50665e; }
.segment-form { display: grid; gap: .5rem; margin-bottom: .9rem; }
.action-row { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
.form-hint { font-size: 12px; color: var(--muted, #50665e); }
.btn-small { min-height: auto; padding: 3px 10px; font-size: 12px; }
.recount-panel { border-top: 1px dashed var(--border, #cfdbd5); padding-top: .7rem; }
.recount-desk { max-width: 20rem; }
.recount-conclusion { width: 100%; }
.recount-evidence { color: var(--muted, #50665e); font-size: 12px; }
.inline-notice { color: #1b5e21; font-size: 13px; margin: .5rem 0 0; }
</style>
