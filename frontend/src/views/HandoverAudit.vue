<script setup lang="ts">
import { computed, ref } from 'vue'
import { receivingDesks } from '@/handover/ledger'
import { useLedger } from '@/handover/useLedger'
import OriginalHandoverPanel from '@/components/OriginalHandoverPanel.vue'

const { ledger, error, refresh } = useLedger()
const filter = ref('全部')
const auditHandoverId = ref('')
const events = computed(() => ledger.value.events.filter(r => filter.value === '全部' || r.desk === filter.value).slice().reverse())
const labels = computed(() => new Map([
  ...ledger.value.checks.map(r => [r.id, r.title] as const),
  ...ledger.value.materials.map(r => [r.id, r.title] as const),
  ...ledger.value.handovers.map(r => [r.id, ledger.value.materials.find(m => m.id === r.materialId)?.title ?? '归档材料'] as const),
  ...ledger.value.recounts.map(r => [r.id, `${r.materialTitle} · ${r.rack}复点`] as const),
]))
function isHandoverTarget(target: string) {
  return ledger.value.handovers.some(h => h.id === target)
}
function viewOriginal(target: string) {
  auditHandoverId.value = target
  document.querySelector('[data-testid="original-handover-panel"]')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}
</script>

<template>
  <section class="page handover-page audit-page">
    <header class="page-head"><div><h2>交接核对</h2><p class="page-desc">按席位核对核发、分段到达、领取、分架复点及办结等实际办理记录；可从原办理续查并送交仍欠复点。</p></div></header>

    <OriginalHandoverPanel v-model:handover-id="auditHandoverId" @changed="refresh" />

    <div class="audit-table-block">
      <label>办理席位 <select v-model="filter" data-testid="audit-desk-filter"><option>全部</option><option v-for="desk in receivingDesks" :key="desk">{{ desk }}</option></select></label>
      <div class="table-scroll">
        <table class="data-table" data-testid="audit-events-table"><thead><tr><th>办理时间</th><th>材料/事项</th><th>办理动作</th><th>接班席</th><th>原办理</th></tr></thead><tbody>
          <tr v-for="event in events" :key="event.id">
            <td>{{ new Date(event.at).toLocaleString() }}</td>
            <td>{{ labels.get(event.target) ?? event.target }}</td>
            <td>{{ event.action }}</td>
            <td>{{ event.desk ?? '—' }}</td>
            <td>
              <button v-if="isHandoverTarget(event.target)" type="button" class="btn btn-small" data-testid="view-original-handover" @click="viewOriginal(event.target)">查看原办理</button>
              <span v-else>—</span>
            </td>
          </tr>
        </tbody></table>
      </div>
      <p v-if="!events.length">暂无匹配的办理记录</p>
      <p v-if="error" role="alert" class="error-text">{{ error }}</p>
    </div>
  </section>
</template>

<style scoped>
.audit-table-block { margin-top: 1.2rem; }
.audit-table-block > label { display: grid; gap: .35rem; max-width: 22rem; font-size: 13px; margin-bottom: .6rem; }
.audit-table-block select { font: inherit; padding: 8px; border: 1px solid #9eafa4; border-radius: 6px; background: #fff; }
.btn-small { min-height: auto; padding: 3px 10px; font-size: 12px; white-space: nowrap; }
</style>
