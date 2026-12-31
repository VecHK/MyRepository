import { PACK_FILE_BYTES, PACK_HEADER_BYTES } from '../../shared/blob-pack'
import type { V3Database } from '../db'

/** Validate that a Pack's DB extents form one complete, gap-free data area. */
export function pack_layout_issue(db: V3Database, pack_id: string): string | null {
  const extents: Array<{ offset: number; length: number }> = []
  const entries = db.prepare(
    'SELECT record_offset AS offset, record_length AS length FROM blob_pack_entries WHERE pack_id = ?',
  ).all(pack_id) as Array<{ offset: number; length: number }>
  const available = db.prepare(
    'SELECT offset, length FROM blob_pack_available_segments WHERE pack_id = ?',
  ).all(pack_id) as Array<{ offset: number; length: number }>
  const retired = db.prepare(
    'SELECT offset, length FROM blob_pack_retired_segments WHERE pack_id = ?',
  ).all(pack_id) as Array<{ offset: number; length: number }>
  extents.push(...entries, ...available, ...retired)
  extents.sort((left, right) => left.offset - right.offset || left.length - right.length)
  let cursor = PACK_HEADER_BYTES
  for (const extent of extents) {
    if (!Number.isSafeInteger(extent.offset) || !Number.isSafeInteger(extent.length) || extent.length <= 0) {
      return 'Pack 布局异常'
    }
    if (extent.offset !== cursor) return 'Pack 区间不连续或重叠'
    cursor += extent.length
    if (cursor > PACK_FILE_BYTES) return 'Pack 区间越界'
  }
  return cursor === PACK_FILE_BYTES ? null : 'Pack 区间未覆盖完整文件'
}
