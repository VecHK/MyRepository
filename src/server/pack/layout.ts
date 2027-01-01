import { PACK_FILE_BYTES, PACK_HEADER_BYTES } from '../../shared/blob-pack'
import type { V3Database } from '../db'

type Extent = { offset: number; length: number }

// SQLite merges three (pack_id, offset) index cursors. UNION ALL is important:
// even identical extents in different tables must be reported as overlaps.
const EXTENTS_SQL = `
  SELECT record_offset AS offset, record_length AS length FROM blob_pack_entries WHERE pack_id = :pack
  UNION ALL SELECT offset, length FROM blob_pack_available_segments WHERE pack_id = :pack
  UNION ALL SELECT offset, length FROM blob_pack_retired_segments WHERE pack_id = :pack
  ORDER BY offset`

function valid_extent(extent: Extent): boolean {
  return Number.isSafeInteger(extent.offset) && Number.isSafeInteger(extent.length)
    && extent.offset >= PACK_HEADER_BYTES && extent.length > 0
    && extent.offset + extent.length <= PACK_FILE_BYTES
}

/** Validate that a Pack's DB extents form one complete, gap-free data area. */
export function pack_layout_issue(db: V3Database, pack_id: string): string | null {
  let cursor = PACK_HEADER_BYTES
  const extents = db.prepare(EXTENTS_SQL).iterate({ pack: pack_id }) as Iterable<Extent>
  for (const extent of extents) {
    if (!valid_extent(extent)) return 'Pack 区间越界或长度非法'
    if (extent.offset !== cursor) return 'Pack 区间不连续或重叠'
    cursor += extent.length
  }
  return cursor === PACK_FILE_BYTES ? null : 'Pack 区间未覆盖完整文件'
}

// Sample the nearest row on each side in *each* index. Look right from the
// start, not the end: a record inside the selected range must not be skipped.
const NEIGHBORS_SQL = [
  ['blob_pack_entries', 'record_offset', 'record_length'],
  ['blob_pack_available_segments', 'offset', 'length'],
  ['blob_pack_retired_segments', 'offset', 'length'],
].map(([table, start, size]) => {
  const columns = `${start} AS offset, ${size} AS length`
  const right = table === 'blob_pack_available_segments' ? '>' : '>='
  return `
    SELECT * FROM (SELECT ${columns} FROM ${table}
      WHERE pack_id = :pack AND ${start} < :start ORDER BY ${start} DESC LIMIT 1)
    UNION ALL SELECT * FROM (SELECT ${columns} FROM ${table}
      WHERE pack_id = :pack AND ${start} ${right} :start ORDER BY ${start} LIMIT 1)`
}).join(' UNION ALL ') + ' ORDER BY offset'

/** Local check under the Pack lock, after the initial full layout validation. */
export function pack_segment_issue(
  db: V3Database,
  pack_id: string,
  segment: Extent & { id: number; pack_id: string },
): string | null {
  if (segment.pack_id !== pack_id || !valid_extent(segment)) return 'Pack 可重用段范围非法'
  const current = db.prepare(`SELECT 1 FROM blob_pack_available_segments
    WHERE id = ? AND pack_id = ? AND offset = ? AND length = ?`)
    .get(segment.id, pack_id, segment.offset, segment.length)
  if (!current) return 'Pack 可重用段已变化'

  let left_end = PACK_HEADER_BYTES
  let right_start = PACK_FILE_BYTES
  let previous_end = PACK_HEADER_BYTES
  const neighbors = db.prepare(NEIGHBORS_SQL).iterate({ pack: pack_id, start: segment.offset }) as Iterable<Extent>
  for (const row of neighbors) {
    if (!valid_extent(row) || row.offset < previous_end) return 'Pack 相邻区间越界或重叠'
    previous_end = row.offset + row.length
    if (row.offset < segment.offset) left_end = previous_end
    else right_start = Math.min(right_start, row.offset)
  }
  return left_end === segment.offset && right_start === segment.offset + segment.length
    ? null : 'Pack 区间不连续或重叠'
}
