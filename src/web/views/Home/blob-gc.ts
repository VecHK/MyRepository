import type { ActionRouteTable } from 'server/api'
import { useEffect, useSyncExternalStore } from 'react'
import { requestAction } from '../../api/action'
import { GC_DAY, cleanupAt, type BlobGcOptions } from '../../../shared/blob-gc'

export type GcStatus = ReturnType<ActionRouteTable['getBlobGcStatus']>
export type GcPage = ReturnType<ActionRouteTable['listBlobGcCandidates']>
export type GcReferences = ReturnType<ActionRouteTable['getBlobReferences']>
export type GcTask = Exclude<GcStatus['task'], null>

export const GC_TASKS: Record<GcTask, string> = {
  scan: '扫描文件',
  rebuild: '重建引用索引',
  clean: '清理文件',
  verify: '深度校验',
}

/** Deep verification reports bytes read; the other tasks report item counts. */
export function taskStatusText(task: GcTask, progress: number) {
  return `${GC_TASKS[task]} · ${task === 'verify' ? sizeText(progress) : progress}`
}

export function sizeText(bytes: number) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB']
  let index = 0
  while (bytes >= 1024 && index < units.length - 1) {
    index++
    bytes /= 1024
  }
  return `${bytes.toLocaleString('zh-CN', { maximumFractionDigits: 2 })} ${units[index]}`
}

export function deadline(since: number, policy: BlobGcOptions, now: number) {
  const due = cleanupAt(since, policy)
  if (due === null) return '—'
  if (due <= now) return '等待清理'
  if (due - now < GC_DAY) return `剩余 ${Math.ceil((due - now) / 3600000)} 小时`
  return `剩余 ${Math.ceil((due - now) / GC_DAY)} 天`
}

// In all-matching mode the map holds exclusions, including those on other pages.
export type Selection = { all: boolean; keys: Map<string, number> }
export function selectedTotals(page: Pick<GcPage, 'total' | 'bytes'>, selection: Selection) {
  const sum = [...selection.keys.values()].reduce((total, size) => total + size, 0)
  return selection.all
    ? { count: page.total - selection.keys.size, bytes: page.bytes - sum }
    : { count: selection.keys.size, bytes: sum }
}

let status: GcStatus | null = null
let timer: ReturnType<typeof setTimeout> | undefined
let sequence = 0
const listeners = new Set<() => void>()

export async function refreshGc() {
  clearTimeout(timer)
  const request = ++sequence
  const next = await requestAction('getBlobGcStatus').catch(() => null)
  if (request !== sequence) return
  status = next
  listeners.forEach(listener => listener())
  if (listeners.size) timer = setTimeout(refreshGc, status?.task ? 1500 : 60000)
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) clearTimeout(timer)
  }
}

export function useBlobGc() {
  useEffect(() => { void refreshGc() }, [])
  return useSyncExternalStore(subscribe, () => status)
}
