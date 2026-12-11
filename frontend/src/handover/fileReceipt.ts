import { MAX_BODY_CHARS } from './ledger'

export type ReceiptDocument = { materialTitle: string; body: string; revision: number; receivedAt: string; rack?: string; kind?: string }

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export async function readReceipt(file: File): Promise<ReceiptDocument> {
  if (file.size > 4 * 1024 * 1024) throw new Error('回执文件不能超过 4 MiB')
  let value: unknown
  try { value = JSON.parse(await file.text()) }
  catch { throw new Error('回执文件内容无法读取为 JSON') }
  if (!record(value) || value.version !== 1 || !record(value.receipt)) throw new Error('未识别的回执格式')
  const { materialTitle, body, revision, receivedAt } = value.receipt
  if (typeof materialTitle !== 'string' || !materialTitle.trim() || materialTitle.length > 200
      || typeof body !== 'string' || !body.trim() || Array.from(body).length > MAX_BODY_CHARS
      || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1
      || typeof receivedAt !== 'string' || !Number.isFinite(Date.parse(receivedAt))) {
    throw new Error('回执缺少有效标题、正文、版本或领取时间')
  }
  return {
    materialTitle,
    body,
    revision,
    receivedAt,
    rack: typeof value.receipt.rack === 'string' ? value.receipt.rack : undefined,
    kind: typeof value.kind === 'string' ? value.kind : undefined,
  }
}
