import { listRows } from '@/data/local-store'
import { MODULE_BY_KEY } from '@/data/modules'

export const materialKinds = ['简报正文', '离线摘录', '发布清单'] as const
// 下游值守席是分架复点事项的受理席位；原有三个席位保持不变。
export const receivingDesks = ['早班', '晚班', '发布值守', '下游值守席'] as const
export type MaterialKind = typeof materialKinds[number]
export type Desk = typeof receivingDesks[number]

export const racks = ['东架', '西架'] as const
export type Rack = typeof racks[number]

/** 正文上限：清点稿规格为 60001 个普通字符，留足余量但防止异常数据撑爆 localStorage。 */
export const MAX_BODY_CHARS = 200000
export const MAX_NOTE_CHARS = 300

type Source = { module: string; row: number; title: string; state: string }
type Material = { id: string; title: string; kind: MaterialKind; revisions: Revision[] }
type Revision = { number: number; body: string; createdAt: string; state: '草稿' | '已核发' | '已撤回'; source?: Source }

/** 一段实际到达的清点稿分片。body 原样保存，不做 trim / 截断 / 邻段补全。 */
export type Segment = {
  id: string
  seq: number
  name: string
  rack: Rack | null
  heading: string
  body: string
  chars: number
  final: boolean
  fingerprint: string
  submitCount: number
  arrivedAt: string
}

/** 发往下游值守席的分架复点事项；evidence 是发送时该架分片的不可变凭据。 */
export type RecountTask = {
  id: string
  code: string
  handoverId: string
  materialId: string
  materialTitle: string
  rack: Rack
  desk: Desk
  segmentId: string
  evidence: { segmentName: string; rack: Rack | null; body: string; chars: number; arrivedAt: string }
  state: '待领取' | '已领取' | '已办结' | '已退回'
  createdAt: string
  claimedAt?: string
  resolvedAt?: string
  conclusion?: string
}

export type Receipt = { materialTitle: string; body: string; kind: MaterialKind; revision: number; source?: Source; receivedAt: string; resolution?: string }
export type Handover = {
  id: string
  materialId: string
  revision: number
  desk: Desk
  state: '待领取' | '已领取' | '已办结' | '已退回'
  createdAt: string
  receipt?: Receipt
  /** 分段清点：按实际到达顺序保存的分片；为空表示整稿一次性交接。 */
  segments?: Segment[]
  expectedSegmentCount?: number
  segmentComplete?: boolean
  recountIds?: string[]
}
type Event = { id: string; at: string; action: string; target: string; desk?: Desk }
export type ReceiptCheck = { id: string; title: string; revision: number; result: '相符' | '有出入'; note: string; checkedAt: string }
export type Ledger = { version: 1; materials: Material[]; handovers: Handover[]; events: Event[]; checks: ReceiptCheck[]; recounts: RecountTask[] }

const storageKey = 'inject-filter-desk:handover:v1'
const now = () => new Date().toISOString()
const id = () => globalThis.crypto?.randomUUID?.() ?? `local-${Date.now()}-${Math.random().toString(36).slice(2)}`

export function charCount(text: string): number {
  // 按码点计数；中文与换行均为 BMP 字符，与题目中的“普通字符”计数一致。
  return Array.from(text).length
}

/** 稳定的内容指纹，用于同一段重复提交时去重。 */
export function fingerprint(text: string): string {
  let hash = 0x811c9dc5
  for (const ch of text) {
    hash ^= ch.codePointAt(0) ?? 0
    hash = Math.imul(hash, 0x01000193)
  }
  return `${charCount(text)}-${(hash >>> 0).toString(16)}`
}

export function readLedger(): Ledger {
  const data = localStorage.getItem(storageKey)
  if (!data) return { version: 1, materials: [], handovers: [], events: [], checks: [], recounts: [] }
  const loaded = JSON.parse(data) as Partial<Ledger>
  if (loaded.version !== 1 || !Array.isArray(loaded.materials) || !Array.isArray(loaded.handovers) || !Array.isArray(loaded.events)) {
    throw new Error('交接台账格式无法读取')
  }
  return {
    version: 1,
    materials: loaded.materials,
    handovers: loaded.handovers,
    events: loaded.events,
    checks: Array.isArray(loaded.checks) ? loaded.checks : [],
    recounts: Array.isArray(loaded.recounts) ? loaded.recounts : [],
  }
}

function update<T>(operation: (ledger: Ledger) => T): T {
  const ledger = readLedger()
  const result = operation(ledger)
  localStorage.setItem(storageKey, JSON.stringify(ledger))
  return result
}

function append(ledger: Ledger, action: string, target: string, desk?: Desk) {
  ledger.events.push({ id: id(), at: now(), action, target, desk })
}

function materialAt(ledger: Ledger, key: string) {
  const item = ledger.materials.find(r => r.id === key)
  if (!item) throw new Error('没有找到此材料')
  return item
}

function revisionAt(item: Material, number: number) {
  const revision = item.revisions.find(r => r.number === number)
  if (!revision) throw new Error('没有找到此材料版本')
  return revision
}

function handoverAt(ledger: Ledger, key: string) {
  const item = ledger.handovers.find(r => r.id === key)
  if (!item) throw new Error('没有找到此交接')
  return item
}

function recountAt(ledger: Ledger, key: string) {
  const item = ledger.recounts.find(r => r.id === key)
  if (!item) throw new Error('没有找到此复点事项')
  return item
}

export function listSourceRecords() {
  return ['filter', 'whitelist', 'sanitize', 'batch'].flatMap(module => {
    const info = MODULE_BY_KEY.get(module)
    return info ? listRows(module).map(row => ({ module, row: row.id, title: `${info.name} · ${row[info.fields[0]]}`, state: row.status })) : []
  })
}

function makeRevision(number: number, body: string, source?: Source): Revision {
  // 原样保留正文（含首尾/内部换行与末字），只校验非空与上限，不再 trim 截断。
  if (body.trim().length === 0) throw new Error('正文须为 1 至 200000 字符')
  if (charCount(body) > MAX_BODY_CHARS) throw new Error(`正文不能超过 ${MAX_BODY_CHARS} 字符`)
  return { number, body, createdAt: now(), state: '草稿', source }
}

export function registerMaterial(title: string, kind: MaterialKind, body: string, source?: Source) {
  const label = title.trim()
  if (!label || label.length > 80) throw new Error('标题须为 1 至 80 字符')
  if (!materialKinds.includes(kind)) throw new Error('材料类别无效')
  return update(ledger => {
    const item = { id: id(), title: label, kind, revisions: [makeRevision(1, body, source)] }
    ledger.materials.push(item)
    append(ledger, '登记材料', item.id)
    return item.id
  })
}

export function reviseMaterial(key: string, body: string, source?: Source) {
  return update(ledger => {
    const item = materialAt(ledger, key)
    const number = item.revisions[item.revisions.length - 1].number + 1
    item.revisions.push(makeRevision(number, body, source))
    append(ledger, '登记修订', item.id)
  })
}

export function changeRelease(key: string, number: number, next: '已核发' | '已撤回') {
  return update(ledger => {
    const revision = revisionAt(materialAt(ledger, key), number)
    if (next === '已核发' && revision.state !== '草稿') throw new Error('只能核发草稿版本')
    if (next === '已撤回' && revision.state !== '已核发') throw new Error('只能撤回已核发版本')
    revision.state = next
    append(ledger, next === '已核发' ? '核发材料' : '撤回核发', key)
  })
}

export function dispatchMaterial(key: string, number: number, desk: Desk) {
  if (!receivingDesks.includes(desk)) throw new Error('接班席无效')
  return update(ledger => {
    const item = materialAt(ledger, key)
    const revision = revisionAt(item, number)
    if (revision.state !== '已核发') throw new Error('该版本当前未核发')
    const transfer: Handover = { id: id(), materialId: key, revision: number, desk, state: '待领取', createdAt: now(), segments: [] }
    ledger.handovers.push(transfer)
    append(ledger, '送交接班席', transfer.id, desk)
    return transfer.id
  })
}

/** 已到达分片按序号拼接，得到接班人当前实际收到的全文。 */
export function assembleSegments(handover: Handover): string {
  return (handover.segments ?? []).slice().sort((a, b) => a.seq - b.seq).map(s => s.body).join('')
}

/** 全稿是否齐：末段（final）实际到达即齐；没有分片的普通交接按整稿处理。 */
export function isDraftComplete(handover: Handover): boolean {
  const segments = handover.segments ?? []
  if (segments.length === 0) return true
  return segments.some(s => s.final) || handover.segmentComplete === true
}

export function draftProgress(handover: Handover, material?: Material) {
  const segments = handover.segments ?? []
  const arrivedChars = segments.reduce((sum, s) => sum + s.chars, 0)
  const assembled = assembleSegments(handover)
  const complete = isDraftComplete(handover)
  const expectedSegments = handover.expectedSegmentCount ?? (segments.length ? Math.max(2, segments.length) : 0)
  const lastSegment = segments[segments.length - 1]
  const missing: { name: string; rack: Rack | null; hint: string }[] = []
  if (segments.length > 0 && !complete) {
    const hasWest = segments.some(s => s.rack === '西架')
    if (!hasWest) missing.push({ name: '末段', rack: '西架', hint: '末段（西架结果）尚未到达' })
    else missing.push({ name: '续段', rack: null, hint: '尚有分段未到达' })
  }
  const fullBodyLength = material ? revisionAt(material, handover.revision).body.length : undefined
  const matchesRegisteredFull = fullBodyLength !== undefined && assembled.length === fullBodyLength
  return {
    segmentCount: segments.length,
    expectedSegments,
    arrivedChars,
    assembledLength: assembled.length,
    complete,
    missing,
    lastSegmentName: lastSegment?.name ?? '',
    fullBodyLength,
    matchesRegisteredFull,
  }
}

export function receiveHandover(key: string) {
  return update(ledger => {
    const handover = handoverAt(ledger, key)
    if (handover.state !== '待领取') throw new Error('此交接已经受理')
    const material = materialAt(ledger, handover.materialId)
    const revision = revisionAt(material, handover.revision)
    if (revision.state !== '已核发') throw new Error('材料已失去领取资格')
    // 分段交接只把实际到达的分片拼入实收凭据；未到的段不补、不借相邻文字。
    const body = (handover.segments?.length ?? 0) > 0 ? assembleSegments(handover) : revision.body
    handover.receipt = { materialTitle: material.title, body, revision: revision.number,
      kind: material.kind, source: revision.source, receivedAt: now() }
    handover.state = '已领取'
    append(ledger, '领取材料', key, handover.desk)
  })
}

export function resolveHandover(key: string, next: '已办结' | '已退回', explanation: string) {
  const reason = explanation.trim()
  if (!reason || reason.length > MAX_NOTE_CHARS) throw new Error(`办理说明须为 1 至 ${MAX_NOTE_CHARS} 字符`)
  return update(ledger => {
    const handover = handoverAt(ledger, key)
    if (handover.state !== '已领取' || !handover.receipt) throw new Error('只有已领取的交接可以办结或退回')
    if (next === '已办结' && (handover.segments?.length ?? 0) > 0 && !isDraftComplete(handover)) {
      const progress = draftProgress(handover)
      const what = progress.missing.map(m => m.hint).join('；') || '分段尚未到齐'
      throw new Error(`清点稿分段未齐（${what}），收到首段不能办结全稿`)
    }
    handover.state = next
    handover.receipt.resolution = reason
    append(ledger, next === '已办结' ? '办结交接' : '退回交接', key, handover.desk)
  })
}

export function publicCatalog(ledger: Ledger) {
  return ledger.materials.flatMap(material => material.revisions.filter(r => r.state === '已核发').map(revision => ({
    title: material.title, kind: material.kind, version: revision.number, body: revision.body,
  })))
}

export function internalReceipt(ledger: Ledger, key: string) {
  const handover = handoverAt(ledger, key)
  if (!handover.receipt) throw new Error('尚无领取凭据')
  return { version: 1, kind: 'handover', ...handover }
}

export function recordReceiptCheck(title: string, revision: number, result: ReceiptCheck['result'], note: string) {
  const explanation = note.trim()
  if (!explanation || explanation.length > MAX_NOTE_CHARS) throw new Error(`核对说明须为 1 至 ${MAX_NOTE_CHARS} 字符`)
  return update(ledger => {
    const item = { id: id(), title, revision, result, note: explanation, checkedAt: now() }
    ledger.checks.push(item)
    append(ledger, `回执核对${result}`, item.id)
    return item.id
  })
}

// ---------------------------------------------------------------------------
// 分段送达
// ---------------------------------------------------------------------------

export type SegmentInput = {
  body: string
  name?: string
  rack?: Rack | null
  heading?: string
  final?: boolean
  expectedSegmentCount?: number
  dedupeKey?: string
}

export type DeliverResult = { segment: Segment; duplicated: boolean; segmentCount: number; complete: boolean }

export function deliverSegment(handoverId: string, input: SegmentInput): DeliverResult {
  const body = input.body ?? ''
  if (body.trim().length === 0) throw new Error('本段正文不能为空')
  if (charCount(body) > MAX_BODY_CHARS) throw new Error(`本段正文不能超过 ${MAX_BODY_CHARS} 字符`)
  return update(ledger => {
    const handover = handoverAt(ledger, handoverId)
    if (handover.state === '已办结') throw new Error('原清点已办结，不能再补送分段')
    handover.segments ??= []
    handover.expectedSegmentCount = input.expectedSegmentCount ?? handover.expectedSegmentCount ?? 2

    const fp = fingerprint(body)
    const existing = handover.segments.find(s => s.fingerprint === fp)
      ?? handover.segments.find(s => s.body === body && (input.rack ? s.rack === input.rack : true))
    if (existing) {
      // 同一段重复提交：只计数、留痕，绝不追加第二份，也不改写既有证据。
      existing.submitCount += 1
      append(ledger, `重复提交${existing.name}已忽略`, handover.id, handover.desk)
      syncReceiptBody(handover)
      return { segment: existing, duplicated: true, segmentCount: handover.segments.length, complete: isDraftComplete(handover) }
    }

    const seq = handover.segments.length + 1
    const rack = input.rack ?? null
    const name = input.name ?? (input.final ? '末段' : `第${seq}段`)
    const segment: Segment = {
      id: id(),
      seq,
      name,
      rack,
      heading: input.heading ?? (rack ? `${rack}清单/结果` : name),
      body,
      chars: charCount(body),
      final: input.final === true,
      fingerprint: fp,
      submitCount: 1,
      arrivedAt: now(),
    }
    handover.segments.push(segment)
    if (segment.final) handover.segmentComplete = true
    append(ledger, `送达${segment.name}${rack ? `·${rack}` : ''}`, handover.id, handover.desk)
    syncReceiptBody(handover)
    return { segment, duplicated: false, segmentCount: handover.segments.length, complete: isDraftComplete(handover) }
  })
}

/** 对已到分段再次提交同一段（重复提交按钮），走同一套幂等去重。 */
export function resubmitSegment(handoverId: string, segmentId: string): DeliverResult {
  return update(ledger => {
    const handover = handoverAt(ledger, handoverId)
    const segment = handover.segments?.find(s => s.id === segmentId)
    if (!segment) throw new Error('没有找到此分段')
    segment.submitCount += 1
    append(ledger, `重复提交${segment.name}已忽略`, handover.id, handover.desk)
    return { segment, duplicated: true, segmentCount: handover.segments?.length ?? 0, complete: isDraftComplete(handover) }
  })
}

function syncReceiptBody(handover: Handover) {
  // 原清点的全稿回执随实际到段拼齐更新；复点事项的证据快照不受影响。
  if (handover.receipt && (handover.segments?.length ?? 0) > 0) {
    handover.receipt.body = assembleSegments(handover)
  }
}

// ---------------------------------------------------------------------------
// 分架复点（发往下游值守席）
// ---------------------------------------------------------------------------

export function recountsForHandover(ledger: Ledger, handoverId: string) {
  return ledger.recounts.filter(r => r.handoverId === handoverId)
}

export function activeRecountForRack(ledger: Ledger, handoverId: string, rack: Rack) {
  return ledger.recounts.find(r => r.handoverId === handoverId && r.rack === rack && r.state !== '已退回')
}

export type DispatchRecountResult = { task: RecountTask; created: boolean }

export function dispatchRecount(handoverId: string, rack: Rack, desk: Desk = '下游值守席'): DispatchRecountResult {
  if (!racks.includes(rack)) throw new Error('架别无效')
  if (!receivingDesks.includes(desk)) throw new Error('值守席无效')
  return update(ledger => {
    const handover = handoverAt(ledger, handoverId)
    const material = materialAt(ledger, handover.materialId)
    const segments = handover.segments ?? []
    const segment = segments
      .filter(s => s.rack === rack)
      .sort((a, b) => b.seq - a.seq)[0]
      ?? segments.filter(s => s.heading.includes(rack)).sort((a, b) => b.seq - a.seq)[0]
    if (!segment) {
      throw new Error(`${rack}分段尚未实际到达，不能凭相邻文字补发${rack}复点`)
    }
    const existing = activeRecountForRack(ledger, handoverId, rack)
    if (existing) {
      append(ledger, `${rack}复点已存在·未另发`, handover.id, desk)
      return { task: existing, created: false }
    }
    const task: RecountTask = {
      id: id(),
      code: `FPD-${rack}-${id().slice(0, 8).toUpperCase()}`,
      handoverId: handover.id,
      materialId: material.id,
      materialTitle: material.title,
      rack,
      desk,
      segmentId: segment.id,
      evidence: { segmentName: segment.name, rack: segment.rack, body: segment.body, chars: segment.chars, arrivedAt: segment.arrivedAt },
      state: '待领取',
      createdAt: now(),
    }
    ledger.recounts.push(task)
    handover.recountIds ??= []
    handover.recountIds.push(task.id)
    append(ledger, `发送${rack}复点`, task.id, desk)
    return { task, created: true }
  })
}

/** 送交当前仍欠的复点：只发“该架分段已到且尚无有效复点”的架，已办过的架绝不重发。 */
export function dispatchPendingRecounts(handoverId: string, desk: Desk = '下游值守席') {
  return update(ledger => {
    const handover = handoverAt(ledger, handoverId)
    const created: RecountTask[] = []
    const skipped: Rack[] = []
    for (const rack of racks) {
      const segment = (handover.segments ?? []).some(s => s.rack === rack || s.heading.includes(rack))
      if (!segment) { skipped.push(rack); continue }
      if (activeRecountForRack(ledger, handoverId, rack)) { skipped.push(rack); continue }
      const result = dispatchRecountWithin(ledger, handover, rack, desk)
      if (result) created.push(result)
    }
    append(ledger, `送交仍欠复点·新送${created.map(t => t.rack).join('、') || '无'}`, handover.id, desk)
    return { created, skipped }
  })
}

// update() 的操作回调里不能再调用会再次 update 的导出函数，这里是同台账内的内部实现。
function dispatchRecountWithin(ledger: Ledger, handover: Handover, rack: Rack, desk: Desk): RecountTask | null {
  const material = materialAt(ledger, handover.materialId)
  const segment = (handover.segments ?? []).filter(s => s.rack === rack || s.heading.includes(rack)).sort((a, b) => b.seq - a.seq)[0]
  if (!segment) return null
  const task: RecountTask = {
    id: id(),
    code: `FPD-${rack}-${id().slice(0, 8).toUpperCase()}`,
    handoverId: handover.id,
    materialId: material.id,
    materialTitle: material.title,
    rack,
    desk,
    segmentId: segment.id,
    evidence: { segmentName: segment.name, rack: segment.rack, body: segment.body, chars: segment.chars, arrivedAt: segment.arrivedAt },
    state: '待领取',
    createdAt: now(),
  }
  ledger.recounts.push(task)
  handover.recountIds ??= []
  handover.recountIds.push(task.id)
  append(ledger, `发送${rack}复点`, task.id, desk)
  return task
}

export function receiveRecount(taskId: string) {
  return update(ledger => {
    const task = recountAt(ledger, taskId)
    if (task.state !== '待领取') throw new Error('此复点事项已经受理')
    task.state = '已领取'
    task.claimedAt = now()
    append(ledger, `领取${task.rack}复点`, task.id, task.desk)
  })
}

export function resolveRecount(taskId: string, next: '已办结' | '已退回', conclusion: string) {
  const text = conclusion.trim()
  if (!text || text.length > MAX_NOTE_CHARS) throw new Error(`总结论须为 1 至 ${MAX_NOTE_CHARS} 字符`)
  return update(ledger => {
    const task = recountAt(ledger, taskId)
    if (task.state !== '已领取') throw new Error('只有已领取的复点事项可以办结或退回')
    task.state = next
    task.conclusion = text
    task.resolvedAt = now()
    append(ledger, `${next === '已办结' ? '办结' : '退回'}${task.rack}复点`, task.id, task.desk)
  })
}

/** 复点凭据下载信封：与内部回执同构，回执复核页也能打开；正文是该架实际证据分片。 */
export function recountReceiptDocument(ledger: Ledger, taskId: string) {
  const task = recountAt(ledger, taskId)
  return {
    version: 1,
    kind: 'recount',
    code: task.code,
    rack: task.rack,
    state: task.state,
    receipt: {
      materialTitle: `${task.materialTitle} · ${task.rack}复点`,
      body: task.evidence.body,
      revision: 1,
      receivedAt: task.claimedAt ?? task.createdAt,
      conclusion: task.conclusion ?? '',
      evidenceChars: task.evidence.chars,
    },
  }
}
