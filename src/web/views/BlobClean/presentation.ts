import { formatBlobId, isBlobId } from '../../../shared/blob-id'
import type { GcHistory } from '../../../shared/blob-gc'
import { sizeText, type GcPage, type GcStatus } from '../Home/blob-gc'

export type GcRow = GcPage['rows'][number]
export type PackCheck = GcStatus['pack_check']
export type PackCheckIssue = PackCheck['report'][number]

export const shortId = (id: string) => `${id.slice(0, 14)}…${id.slice(-5)}`
export const formatTime = (ms: number) => new Date(ms).toLocaleString('zh-CN', { hour12: false })

/** Deep-check issues carry raw content hashes; display them like candidate rows. */
export function displayBlobId(value: string) {
  return isBlobId(value) ? formatBlobId(value) : value
}

/** One row per physical location: same blob may live in a loose file and in Packs. */
export function candidateRowKey(row: Pick<GcRow, 'kind' | 'pack_id' | 'location_id' | 'purpose' | 'blob_id'>) {
  if (row.kind === 'pack-file') return `pack-file:${row.pack_id ?? ''}`
  return row.kind === 'pack'
    ? `pack:${row.pack_id ?? ''}:${row.location_id ?? ''}:${row.blob_id ?? ''}`
    : `loose:${row.purpose}:${row.blob_id ?? ''}`
}

export function candidateLocation(row: Pick<GcRow, 'kind' | 'pack_id'>): {
  text: string
  title: string | null
  pack: boolean
} {
  if (row.kind === 'pack-file') {
    return row.pack_id
      ? { text: `Pack 文件 ${shortId(row.pack_id)}`, title: row.pack_id, pack: true }
      : { text: 'Pack 文件', title: null, pack: true }
  }
  if (row.kind !== 'pack') return { text: '旧文件', title: null, pack: false }
  return row.pack_id
    ? { text: `Pack ${shortId(row.pack_id)}`, title: row.pack_id, pack: true }
    : { text: 'Pack', title: null, pack: true }
}

export function candidateSizeNote(row: Pick<GcRow, 'kind' | 'record_length'>): string | null {
  if (row.kind !== 'pack') return null
  return row.record_length === null
    ? 'payload'
    : `payload · Pack 记录（含头）${sizeText(row.record_length)}`
}

export const PACK_LIST_NOTE = 'Pack 行大小按 payload 计，另列 Pack 记录（含头）长度。'
export const PACK_CLEAN_NOTE = 'Pack 记录清理后仅变为 Pack 内可重用空间，Pack 文件不会缩小，空 Pack 不会自动删除；旧独立文件清理才会直接释放磁盘空间。'

export function cleanConfirmMessage(count: number, bytes: number) {
  return `清理选中的 ${count} 个无引用项，可回收 ${sizeText(bytes)}。${PACK_CLEAN_NOTE}`
}

export function selectionSummary(count: number, bytes: number) {
  return `已选 ${count} 项 · 可回收 ${sizeText(bytes)}（Pack 记录仅变为可重用空间，Pack 不缩小、空 Pack 不自动删除）`
}

export function historySummary(job: Pick<GcHistory, 'mode' | 'removed' | 'skipped' | 'failed' | 'bytes'>) {
  return `${job.mode === 'auto' ? '自动' : '手动'}清理 · 清理 ${job.removed} 项 · 跳过 ${job.skipped} · 失败 ${job.failed} · 可回收 ${sizeText(job.bytes)}`
}

export function policyConfirmMessage(days: number) {
  return `从现在开始计时，连续无引用满 ${days} 天的项将在扫描时自动清理。旧独立文件（包括原文件和未登记分片）会被永久删除；Pack 记录会被永久移除并转为可重用空间，Pack 文件不会缩小、空 Pack 不会自动删除。`
}

export const PACK_CHECK_KINDS: Record<PackCheckIssue['kind'], string> = {
  pack: 'Pack 结构',
  record: 'Pack 记录',
  content: '内容校验',
  'pack-file': 'Pack 文件',
  loose: '旧独立文件',
}

export function packCheckKindLabel(kind: string) {
  return PACK_CHECK_KINDS[kind as PackCheckIssue['kind']] ?? kind
}

export function packCheckErrorText(error: string) {
  return `深度校验失败：${error}`
}
