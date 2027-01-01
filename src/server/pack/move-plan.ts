import { PACK_FILE_BYTES, PACK_HEADER_BYTES } from '../../shared/blob-pack'
import type { V3Database } from '../db'
import { record_length } from './format'
import { getPackThresholdBytes } from './preferences'
import type { PackEntryLocation, PackSegment } from './store'

export type MoveGoal = {
  id: number
  purpose: string
  blob_id: string
  payload_size: number
  used_bytes: number
  used_records: number
  packed: number
}

export function moveBudget(payload_size: number): number {
  return Math.min(64 * 1024 * 1024, 4 * payload_size)
}

type Step = { source: PackEntryLocation; destination: PackSegment | null }
type Plan = { steps: Step[]; scratch: number; external: number; bytes: number }

function better(candidate: Plan, current: Plan | undefined): boolean {
  if (!current) return true
  if (candidate.scratch !== current.scratch) return candidate.scratch < current.scratch
  if (candidate.external !== current.external) return candidate.external < current.external
  if (candidate.bytes !== current.bytes) return candidate.bytes < current.bytes
  return candidate.steps.length < current.steps.length
}

/**
 * A window grows from a free extent in either direction. Only displace the
 * records intersecting the requested range; never count retired bytes. Simulate
 * first-fit outside it, largest blocker first. The worker executes just the
 * first step, then replans against the actual layout (including new leases).
 */
export function planPackMove(
  db: V3Database,
  purpose: string,
  payload_size: number,
  used_bytes = 0,
  used_records = 0,
): Plan | undefined {
  const target = record_length(payload_size)
  const remaining = moveBudget(payload_size) - used_bytes - target
  const count = 64 - used_records - 1
  if (remaining <= 0 || count <= 0) return
  const totals = db.prepare(`SELECT sum(s.length) AS total, max(s.length) AS largest
    FROM blob_pack_available_segments s JOIN blob_packs p ON p.id=s.pack_id
    WHERE p.purpose=?`).get(purpose)!
  if (Number(totals.total) < target || Number(totals.largest) >= target) return
  const threshold = getPackThresholdBytes(db)

  // Bound foreground admission work even for Packs containing millions of
  // tiny records. If no placement can be proven, allocate a new Pack.
  const holes = db.prepare(`SELECT s.* FROM blob_pack_available_segments s
    JOIN blob_packs p ON p.id=s.pack_id WHERE p.purpose=?
    ORDER BY s.length DESC,p.create_date,p.id,s.offset LIMIT 256`).all(purpose) as PackSegment[]
  const right = db.prepare(`SELECT e.*, ? AS purpose FROM blob_pack_entries e
    WHERE pack_id=? AND record_offset>=? AND record_offset<? ORDER BY record_offset LIMIT ?`)
  const left = db.prepare(`SELECT e.*, ? AS purpose FROM blob_pack_entries e
    WHERE pack_id=? AND record_offset<? ORDER BY record_offset DESC LIMIT ?`)
  let best: Plan | undefined
  for (const anchor of holes) {
    const { pack_id, offset, length } = anchor
    for (const forward of [true, false]) {
      const start = forward ? offset : offset + length - target
      const end = start + target
      if (start < PACK_HEADER_BYTES || end > PACK_FILE_BYTES) continue
      const rows = (forward
        ? right.all(purpose, pack_id, offset + length, end, count + 1)
        : left.all(purpose, pack_id, offset, count + 1)) as PackEntryLocation[]
      const entries = rows.filter(e => e.record_offset + e.record_length > start)
      if (!entries.length || entries.length > count
        || entries.some(e => e.payload_length <= 0 || e.payload_length > threshold)) continue
      const overlap = (at: number, size: number) => Math.max(0, Math.min(end, at + size) - Math.max(start, at))
      const live = entries.reduce((sum, e) => sum + overlap(e.record_offset, e.record_length), 0)
      const free = holes.reduce((sum, h) => sum + (h.pack_id === pack_id ? overlap(h.offset, h.length) : 0), 0)
      if (live + free !== target) continue

      const plan: Plan = { steps: [], scratch: 0, external: 0, bytes: 0 }
      const consumed = new Map<number, number>()
      for (const source of entries.sort((a, b) => b.record_length - a.record_length)) {
        const fits = (hole: PackSegment) => {
          const at = hole.offset + (consumed.get(hole.id) ?? 0)
          return at + source.record_length <= hole.offset + hole.length
            && (hole.pack_id !== pack_id || !overlap(at, source.record_length))
        }
        const destination = holes.find(h => h.pack_id === pack_id && fits(h))
          ?? holes.find(h => h.pack_id !== pack_id && fits(h)) ?? null
        if (destination) {
          consumed.set(destination.id, (consumed.get(destination.id) ?? 0) + source.record_length)
          if (destination.pack_id !== pack_id) plan.external++
        } else {
          // Reserve both writes for a scratch round-trip.
          plan.scratch++
          plan.bytes += source.payload_length
        }
        plan.bytes += source.record_length
        if (plan.bytes > remaining || entries.length + plan.scratch > count) break
        plan.steps.push({ source, destination })
      }
      if (plan.steps.length === entries.length && better(plan, best)) best = plan
    }
  }
  return best
}
