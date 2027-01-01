import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import type { SQLInputValue } from 'node:sqlite'
import { z } from 'zod'
import { steps_are_tag_only, type BulkTagStep } from '../../shared/bulk-transform-steps'
import type { FilterGroup } from '../../shared/filter'
import type { ItemID } from '../../shared/item'
import { inventoryRoots } from '../gc/files'
import { VISIBLE_ITEM_SQL } from '../repo/documents'
import { compile_bulk_transform_would_change_sql, compile_filter_groups_sql } from '../repo/filter-sql'
import type { V3Repository } from '../repo/repository'
import { migrateLooseToPack } from './move'
import { looseFile } from './move-io'
import { getPackThresholdBytes } from './preferences'

const PREVIEW_PAGE = 256
const MIGRATION_PAGE = 32
const MIGRATION_BYTES = 64 * 1024 * 1024
const PLAN_TTL = 24 * 60 * 60 * 1000

const planSchema = z.strictObject({ plan: z.uuid() })
const pageSchema = planSchema.extend({ after: z.string().regex(/^[0-9a-f]{64}$/).optional() })
type Page = z.infer<typeof pageSchema>

// Keep the original matches even when an earlier step changes the filter's
// result. Only the small preview sample ever crosses the wire for Pack alone.
export function prepareBulkPack(repo: V3Repository, groups: FilterGroup[]) {
  const { db } = repo
  const filter = compile_filter_groups_sql(groups)
  db.exec(`
    CREATE TEMP TABLE IF NOT EXISTS bulk_pack_plans(
      plan TEXT PRIMARY KEY, touched INTEGER, total INTEGER, phase TEXT);
    CREATE TEMP TABLE IF NOT EXISTS bulk_pack_roots(
      plan TEXT REFERENCES bulk_pack_plans ON DELETE CASCADE, id INTEGER,
      PRIMARY KEY(plan,id)) WITHOUT ROWID;
    CREATE TEMP TABLE IF NOT EXISTS bulk_pack_blobs(
      plan TEXT REFERENCES bulk_pack_plans ON DELETE CASCADE, blob_id TEXT,
      PRIMARY KEY(plan,blob_id)) WITHOUT ROWID;`)
  db.prepare('DELETE FROM bulk_pack_plans WHERE touched < ?').run(Date.now() - PLAN_TTL)
  const plan = randomUUID()
  db.prepare('INSERT INTO bulk_pack_plans(plan,touched) VALUES(?,?)').run(plan, Date.now())
  try {
    const inserted = db.prepare(`INSERT INTO bulk_pack_roots
      SELECT ?,id FROM items WHERE role <> 'tag' AND ${VISIBLE_ITEM_SQL} AND (${filter.sql})`)
      .run(plan, ...filter.params as SQLInputValue[])
    const sample = db.prepare('SELECT id FROM bulk_pack_roots WHERE plan=? ORDER BY id LIMIT 100').all(plan)
    return { plan, matched_items: Number(inserted.changes), preview_ids: sample.map(row => row.id as ItemID) }
  } catch (error) {
    db.prepare('DELETE FROM bulk_pack_plans WHERE plan=?').run(plan)
    throw error
  }
}

// Rebuild on the first execution page, after all metadata writes have committed.
// IN pushes the item constraint into each arm of the indexed blob_uses view.
function collectReferences(repo: V3Repository, plan: string, phase: string) {
  const { db } = repo
  if (!db.prepare('SELECT ready FROM blob_gc_state WHERE id=1').get()?.ready) {
    throw new Error('Blob 引用索引尚未就绪，请先重建索引')
  }
  db.prepare('DELETE FROM bulk_pack_blobs WHERE plan=?').run(plan)
  const inserted = db.prepare(`
    WITH RECURSIVE scope(id) AS (
      SELECT id FROM bulk_pack_roots WHERE plan=?
      UNION SELECT items.id FROM scope JOIN items ON items.parent_id=scope.id
    )
    INSERT OR IGNORE INTO bulk_pack_blobs
    SELECT ?,blob_id FROM blob_uses WHERE item_id IN (SELECT id FROM scope)
  `).run(plan, plan)
  db.prepare('UPDATE bulk_pack_plans SET total=?,phase=? WHERE plan=?').run(inserted.changes, phase, plan)
  return Number(inserted.changes)
}

function requirePlan(repo: V3Repository, plan: string) {
  const { db } = repo
  const exists = db.prepare("SELECT 1 FROM sqlite_temp_master WHERE name='bulk_pack_plans'").get()
  const row = exists && db.prepare('UPDATE bulk_pack_plans SET touched=? WHERE plan=? RETURNING total,phase')
    .get(Date.now(), plan)
  if (!row) throw new Error('Pack 计划已失效，请重新预览')
  return row
}

async function page(repo: V3Repository, input: Page, phase: 'preview' | 'migrate') {
  const { plan, after } = input
  const current = requirePlan(repo, plan)
  if (after && current.phase !== phase) throw new Error('Pack 计划阶段已变化，请重新预览')
  const total = after ? Number(current.total) : collectReferences(repo, plan, phase)
  const move = phase === 'migrate'
  const limit = move ? MIGRATION_PAGE : PREVIEW_PAGE
  const rows = repo.db.prepare(`
    SELECT r.blob_id, b.size,
      (SELECT count(*) FROM blob_pack_entries e WHERE e.blob_id=r.blob_id) AS packed
    FROM bulk_pack_blobs r LEFT JOIN blobs b ON b.id=r.blob_id
    WHERE r.plan=? AND r.blob_id>? ORDER BY r.blob_id LIMIT ?
  `).all(plan, after ?? '', limit + 1) as { blob_id: string; size: number | null; packed: number }[]
  const roots = await inventoryRoots(repo.blob_store)
  const threshold = getPackThresholdBytes(repo.db)
  const enabled = new Set(repo.pack_config.purposes)
  const pending = repo.db.prepare(`SELECT 1 FROM blob_pack_pending_moves WHERE blob_id=? AND purpose=?
    UNION ALL SELECT 1 FROM blob_pack_move_scratch WHERE blob_id=?`)
  const badHash = repo.db.prepare(`SELECT 1 FROM blob_gc_files
    WHERE root=? AND blob_id=? AND signature=? AND issue='哈希不符'`)
  const skipped = { packed: 0, disabled: 0, too_large: 0, missing: 0, invalid: 0, pending: 0, changed: 0 }
  let locations = 0
  let bytes = 0
  let checked = 0
  for (const { blob_id, size, packed } of rows) {
    if (checked === limit || (move && bytes >= MIGRATION_BYTES)) break
    checked++
    skipped.packed += packed
    let found = packed > 0
    const packedPurposes = packed ? repo.blobs.pack.entries_for_blob(blob_id).map(entry => entry.purpose) : []
    for (const { root, purpose } of roots) {
      // Readers may temporarily pin the old file after the Pack switch.
      if (packedPurposes.includes(purpose)) continue
      try {
        const file = looseFile(repo.blob_store, purpose, blob_id)
        if (!file) continue
        found = true
        const loosePath = repo.blob_store.path_for_blob(root, blob_id)
        if (size === null || file.size !== size || size <= 0 || badHash.get(root, blob_id, file.signature)
          || repo.blob_health.known_bad_loose_paths(blob_id)?.has(loosePath)) {
          skipped.invalid++
          continue
        }
        fs.accessSync(loosePath, fs.constants.R_OK)
      } catch {
        found = true
        skipped.invalid++
        continue
      }
      if (!enabled.has(purpose)) skipped.disabled++
      else if (size > threshold) skipped.too_large++
      else if (pending.get(blob_id, purpose, blob_id)) skipped.pending++
      else if (move && !await migrateLooseToPack(repo, blob_id, purpose)) skipped.changed++
      else {
        locations++
        bytes += size
      }
    }
    if (!found) skipped.missing++
  }
  const next = checked < rows.length ? rows[checked - 1].blob_id : null
  return { total, checked, locations, bytes, skipped, next }
}

export function bulkPackActions(repo: V3Repository) {
  return {
    bulkPackItemIds(input: { plan: string; after_id?: ItemID; steps?: BulkTagStep[] }) {
      const { plan, after_id, steps } = planSchema.extend({
        after_id: z.number().int().optional(), steps: z.array(z.unknown()).optional(),
      }).parse(input)
      requirePlan(repo, plan)
      if (steps && !steps_are_tag_only(steps as BulkTagStep[])) throw new Error('只能预筛标签步骤')
      const filter = steps ? compile_bulk_transform_would_change_sql(steps as BulkTagStep[]) : { sql: '1', params: [] }
      return repo.db.prepare(`SELECT r.id FROM bulk_pack_roots r JOIN items ON items.id=r.id
        WHERE r.plan=? AND r.id>? AND (${filter.sql}) ORDER BY r.id LIMIT 1000`)
        .all(plan, after_id ?? -1, ...filter.params as SQLInputValue[]).map(row => row.id as ItemID)
    },
    previewBulkPack(input: Page) {
      return page(repo, pageSchema.parse(input), 'preview')
    },
    migrateBulkPackInLock(input: Page) {
      if (!repo.is_locked()) throw new Error('repository is not locked')
      const payload = pageSchema.parse(input)
      return repo.gc.withPackMaintenance(() => page(repo, payload, 'migrate'))
    },
    releaseBulkPack(input: { plan: string }) {
      const { plan } = planSchema.parse(input)
      requirePlan(repo, plan)
      repo.db.prepare('DELETE FROM bulk_pack_plans WHERE plan=?').run(plan)
      return { message: 'done' }
    },
  }
}
