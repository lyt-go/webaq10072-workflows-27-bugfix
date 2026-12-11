<script setup lang="ts">
import { computed, ref } from 'vue'
import { changeRelease, dispatchMaterial, listSourceRecords, materialKinds, receivingDesks, registerMaterial, reviseMaterial, MAX_BODY_CHARS, type Desk, type MaterialKind } from '@/handover/ledger'
import { useLedger } from '@/handover/useLedger'
import OriginalHandoverPanel from '@/components/OriginalHandoverPanel.vue'

const { ledger, notice, error, run, refresh } = useLedger()
const title = ref('')
const body = ref('')
const kind = ref<MaterialKind>('简报正文')
const source = ref('')
const selected = ref('')
const desk = ref<Desk>('早班')
const keyword = ref('')
const records = ref<ReturnType<typeof listSourceRecords>>([])
const materials = computed(() => ledger.value.materials.filter(r => r.title.includes(keyword.value.trim())))
const current = computed(() => ledger.value.materials.find(r => r.id === selected.value))

function loadRecords() {
  run(() => { records.value = listSourceRecords() }, '已读取现有工作台记录')
}

function save() {
  const record = records.value.find(r => `${r.module}:${r.row}` === source.value)
  if (current.value) {
    if (run(() => { reviseMaterial(selected.value, body.value, record); return true }, '修订已登记')) body.value = ''
  } else {
    const key = run(() => registerMaterial(title.value, kind.value, body.value, record), '材料已登记，正文按原样完整保存')
    if (key) { selected.value = key; title.value = ''; body.value = ''; refresh() }
  }
}

function edit(key: string) {
  selected.value = key
  body.value = ''
  source.value = ''
}
</script>

<template>
  <section class="page handover-page material-page">
    <header class="page-head">
      <div><h2>交接材料</h2><p class="page-desc">登记版本、关联审查记录并核发给接班席；长稿按分段到达，逐段核对。</p></div>
      <RouterLink class="btn" to="/handover/desk" data-testid="go-desk">前往接班办理</RouterLink>
    </header>
    <label>筛选材料标题 <input v-model="keyword" type="search" data-testid="material-search" /></label>
    <ul class="handover-list">
      <li v-for="item in materials" :key="item.id">
        <button class="btn" type="button" :data-testid="`material-item-${item.id}`" @click="edit(item.id)">{{ item.title }}</button>
        <span>{{ item.kind }} · {{ item.revisions.length }} 版</span>
      </li>
      <li v-if="!materials.length">暂无匹配的交接材料</li>
    </ul>
    <button type="button" class="btn" data-testid="new-material" @click="edit('')">新建材料</button>
    <form class="handover-form material-form" @submit.prevent="save">
      <h3>{{ current ? `修订 ${current.title}` : '登记材料' }}</h3>
      <template v-if="!current">
        <label>材料标题 <input v-model="title" required maxlength="80" data-testid="material-title" /></label>
        <label>材料类别 <select v-model="kind" data-testid="material-kind"><option v-for="name in materialKinds" :key="name">{{ name }}</option></select></label>
      </template>
      <label>材料正文
        <textarea
          v-model="body"
          required
          rows="8"
          :maxlength="MAX_BODY_CHARS"
          data-testid="material-body"
          placeholder="可粘贴 60001 字符的北库清点稿（含换行与末字），不会截断"
        />
      </label>
      <p class="char-count" data-testid="material-char-count">当前正文 {{ Array.from(body).length }} 字符（上限 {{ MAX_BODY_CHARS }}，原样保存换行与末字）</p>
      <details @toggle="($event.target as HTMLDetailsElement).open && loadRecords()">
        <summary>关联工作台原记录</summary>
        <label>来源记录 <select v-model="source"><option value="">无关联</option><option v-for="record in records" :key="`${record.module}:${record.row}`" :value="`${record.module}:${record.row}`">{{ record.title }} · {{ record.state }}</option></select></label>
      </details>
      <button type="submit" class="btn primary" data-testid="save-material">{{ current ? '登记修订' : '登记材料' }}</button>
    </form>
    <section v-if="current" aria-label="材料版本" class="version-section">
      <h3>版本与送交</h3>
      <label>接班席 <select v-model="desk" data-testid="dispatch-desk-select"><option v-for="name in receivingDesks" :key="name">{{ name }}</option></select></label>
      <article v-for="revision in current.revisions" :key="revision.number" class="handover-card">
        <h4>第 {{ revision.number }} 版 · {{ revision.state }} · {{ Array.from(revision.body).length }} 字符</h4>
        <p class="handover-body revision-body" data-testid="revision-body">{{ revision.body }}</p>
        <p v-if="revision.source">来源 {{ revision.source.title }} · {{ revision.source.state }}</p>
        <button v-if="revision.state === '草稿'" class="btn" data-testid="release-revision" @click="run(() => changeRelease(current!.id, revision.number, '已核发'), '版本已核发')">核发材料</button>
        <template v-if="revision.state === '已核发'">
          <button class="btn primary" data-testid="dispatch-material" @click="run(() => dispatchMaterial(current!.id, revision.number, desk), '已送交接班席')">送交接班席</button>
          <button class="btn" data-testid="withdraw-revision" @click="run(() => changeRelease(current!.id, revision.number, '已撤回'), '已撤回核发')">撤回核发</button>
        </template>
      </article>
    </section>
    <OriginalHandoverPanel v-if="current" :material-id="current.id" @changed="refresh" />
    <p v-if="notice" role="status">{{ notice }}</p>
    <p v-if="error" role="alert" class="error-text">{{ error }}</p>
  </section>
</template>

<style scoped>
.material-form { max-width: 52rem; }
.char-count { margin: -0.2rem 0 0; font-size: 12px; color: var(--muted, #50665e); }
.revision-body {
  max-height: 180px;
  overflow-y: auto;
  border: 1px solid var(--border, #cfdbd5);
  border-radius: 0.5rem;
  background: #fff;
  padding: 0.55rem 0.7rem;
  font-size: 13px;
}
.version-section { margin-top: 1rem; }
.version-section > label { display: grid; gap: .35rem; max-width: 22rem; font-size: 13px; margin-bottom: .6rem; }
.version-section select { font: inherit; padding: 8px; border: 1px solid #9eafa4; border-radius: 6px; background: #fff; }
</style>
