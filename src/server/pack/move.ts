import fs from 'node:fs'
import { PACK_FILE_BYTES, PACK_HEADER_BYTES } from '../../shared/blob-pack'
import { with_v3_transaction } from '../db'
import { unchangedShard, type DiskFile } from '../gc/files'
import type { V3Repository } from '../repo/repository'
import { record_length } from './format'
import { looseFile, recoverStages, removeStage, verifiedLoose, verifiedPack, writePack, writeScratch } from './move-io'
import { moveBudget, planPackMove, type MoveGoal } from './move-plan'
import { getPackThresholdBytes } from './preferences'
import type { PackEntryLocation, PackSegment } from './store'

function eligible(repo: V3Repository, purpose: string, blob_id: string, size: number): boolean {
  repo.blob_health.assert_available()
  return repo.pack_config.purposes.includes(purpose) && size > 0 && size <= getPackThresholdBytes(repo.db)
    && record_length(size) <= PACK_FILE_BYTES - PACK_HEADER_BYTES
    && !!repo.db.prepare('SELECT 1 FROM blobs WHERE id=? AND size=?').get(blob_id, size)
}

/** Autocommit *before* I/O: failed writes, rolled-back switches and crashes all
 * spend the same persistent budget. Never refund or renew it on a retry. */
function charge(repo: V3Repository, goal: MoveGoal, bytes: number) {
  if (!eligible(repo, goal.purpose, goal.blob_id, goal.payload_size)) throw new Error('Pack 迁移条件已变化')
  const result = repo.db.prepare(`UPDATE blob_pack_pending_moves
    SET used_bytes=used_bytes+?, used_records=used_records+1
    WHERE id=? AND used_records<64 AND used_bytes+?<=?`)
    .run(bytes, goal.id, bytes, moveBudget(goal.payload_size))
  if (!result.changes) throw new Error('Pack 迁移预算已用尽')
}

/** No await between checking pins and unlinking. New readers already see the
 * committed Pack; an older loose handle may still open its stream by name. */
function finishLoose(repo: V3Repository, id: number, purpose: string, file: DiskFile) {
  repo.blob_health.assert_available()
  if (repo.blob_store.inUse(file.blob_id)) return
  const current = looseFile(repo.blob_store, purpose, file.blob_id)
  if (current && file.root === current.root && file.signature === current.signature) {
    fs.unlinkSync(unchangedShard(repo.blob_store, file))
  }
  repo.db.prepare('DELETE FROM blob_pack_move_cleanup WHERE location_id=?').run(id)
}

type Cleanup = { location_id: number; root: string; signature: string; blob_id: string; pack_id: string }
const CLEANUPS = `SELECT c.*,e.blob_id,e.pack_id FROM blob_pack_move_cleanup c
  JOIN blob_pack_entries e ON e.id=c.location_id ORDER BY c.location_id`

async function retryCleanup(repo: V3Repository, row: Cleanup) {
  const { pack_id, blob_id, location_id, root, signature } = row
  if (repo.blob_store.inUse(blob_id)) return
  const pack = repo.blobs.pack
  await repo.blobs.with_blob_lock(blob_id, () => pack.with_lock(pack_id, async () => {
    const entry = pack.entries_for_blob(blob_id).find(e => e.id === location_id)
    if (!entry) return
    await verifiedPack(repo, entry)
    finishLoose(repo, location_id, entry.purpose, { root, signature, blob_id, size: entry.payload_length })
  }))
}

/** Called after PackStore releases pre-restart reader quarantine. */
export async function recoverPackMoves(repo: V3Repository): Promise<void> {
  repo.blob_health.assert_available()
  await recoverStages(repo)
  for (const row of repo.db.prepare(CLEANUPS).all() as Cleanup[]) await retryCleanup(repo, row)
}

/** Caller holds the Blob lock. Normal upload registration would renew the
 * unreferenced clock or deduplicate against the very copy being moved. */
async function packLoose(repo: V3Repository, purpose: string, file: DiskFile, goal?: MoveGoal): Promise<boolean> {
  const { blob_id, size, root, signature } = file
  const { db, blobs } = repo
  const pack = blobs.pack
  if (!eligible(repo, purpose, blob_id, size)) return false
  if (pack.entries_for_blob(blob_id).some(entry => entry.purpose === purpose)) return false
  const source = await verifiedLoose(repo, file)
  if (!source) return false
  for (;;) {
    const segment = goal?.packed
      ? pack.find_available_segment(purpose, record_length(size))
      : await pack.allocate_segment(purpose, size, false)
    if (!segment) return false
    const moved = await pack.with_lock(segment.pack_id, async () => {
      if (!pack.segment_available(segment)) return null
      if (!eligible(repo, purpose, blob_id, size)) return false
      unchangedShard(repo.blob_store, file)
      await writePack(repo, purpose, source, segment, () => {
        if (goal) charge(repo, goal, record_length(size))
      })
      const location = with_v3_transaction(db, () => {
        if (!eligible(repo, purpose, blob_id, size)) return null
        unchangedShard(repo.blob_store, file)
        const id = pack.insert_entry_in_transaction(segment, blob_id, size)
        db.prepare('INSERT INTO blob_pack_move_cleanup(location_id,root,signature) VALUES(?,?,?)')
          .run(id, root, signature)
        db.prepare('UPDATE blob_gc_files SET candidate=NULL WHERE root=? AND blob_id=?').run(root, blob_id)
        if (goal) {
          if (goal.blob_id === blob_id) db.prepare('UPDATE blob_pack_pending_moves SET packed=1 WHERE id=?').run(goal.id)
          else db.prepare('DELETE FROM blob_pack_move_scratch WHERE goal=? AND blob_id=?').run(goal.id, blob_id)
        }
        return id
      })
      if (location === null) return false
      finishLoose(repo, location, purpose, file)
      return true
    })
    if (moved !== null) return moved
  }
}

/** The bulk caller holds the maintenance gate, but not the content lock. */
export async function migrateLooseToPack(repo: V3Repository, blob_id: string, purpose: string): Promise<boolean> {
  return repo.blobs.with_blob_lock(blob_id, async () => {
    if (!repo.pack_config.purposes.includes(purpose)) return false
    const file = looseFile(repo.blob_store, purpose, blob_id)
    if (!file) return false
    // Do not let a bulk operation bypass a pending goal's cumulative budget.
    if (repo.db.prepare(`SELECT 1 FROM blob_pack_pending_moves WHERE blob_id=? AND purpose=?
      UNION ALL SELECT 1 FROM blob_pack_move_scratch WHERE blob_id=?`).get(blob_id, purpose, blob_id)) return false
    return packLoose(repo, purpose, file)
  })
}

async function displace(repo: V3Repository, goal: MoveGoal, file: DiskFile,
  source: PackEntryLocation, destination: PackSegment | null) {
  const { db, blobs } = repo
  const { pack } = blobs
  const { purpose } = goal
  const { blob_id, pack_id, payload_length, record_length: length } = source
  const ids = [...new Set([pack_id, destination?.pack_id ?? pack_id])].sort()
  const move = async () => {
    const current = pack.entries_for_blob(blob_id).find(e => e.id === source.id)
    if (!current || current.pack_id !== pack_id || current.purpose !== purpose) return
    if (destination && !pack.segment_available(destination)) return
    const payload = await verifiedPack(repo, current)
    if (!eligible(repo, purpose, blob_id, payload_length)) return
    unchangedShard(repo.blob_store, file)
    let scratch: Awaited<ReturnType<typeof writeScratch>> | undefined
    if (destination) {
      await writePack(repo, purpose, payload, destination, () => charge(repo, goal, length))
    } else {
      scratch = await writeScratch(repo, current, payload, () => charge(repo, goal, payload_length))
    }
    const switched = with_v3_transaction(db, () => {
      if (!eligible(repo, purpose, goal.blob_id, goal.payload_size)
        || !eligible(repo, purpose, blob_id, payload_length)) return
      unchangedShard(repo.blob_store, file)
      if (destination) {
        const replacement = pack.insert_entry_in_transaction(destination, blob_id, payload_length)
        db.prepare('UPDATE blob_pack_move_cleanup SET location_id=? WHERE location_id=?').run(replacement, current.id)
      } else {
        unchangedShard(repo.blob_store, scratch!.file)
        db.prepare('INSERT INTO blob_pack_move_scratch(goal,blob_id) VALUES(?,?)').run(goal.id, blob_id)
      }
      const state = pack.remove_entry_in_transaction(current.id)
      db.prepare('UPDATE blob_pack_gc_entries SET candidate=NULL WHERE location_id=?').run(current.id)
      if (state === 'retired') {
        db.prepare('UPDATE blob_pack_pending_moves SET waiting_for=? WHERE id=?').run(current.id, goal.id)
      }
      return true
    })
    if (switched && scratch?.stage) await removeStage(repo, scratch.stage)
  }
  // Maintenance serializes goals. Ordinary writes take only one Blob lock;
  // acquire Pack locks last, always in the same order.
  await blobs.with_blob_lock(blob_id, () => pack.with_lock(ids[0], () => ids.length === 1
    ? move() : pack.with_lock(ids[1], move)))
}

function finishGoal(repo: V3Repository, goal: MoveGoal) {
  repo.db.prepare('DELETE FROM blob_pack_pending_moves WHERE id=?').run(goal.id)
}

async function runGoal(repo: V3Repository, goal: MoveGoal) {
  const { blob_id, purpose, payload_size: size, used_bytes, used_records } = goal
  const { db, blobs } = repo
  const remaining = moveBudget(size) - used_bytes
  if (!eligible(repo, purpose, blob_id, size)) {
    if (!db.prepare('SELECT 1 FROM blobs WHERE id=? AND size=?').get(blob_id, size)) finishGoal(repo, goal)
    return
  }
  if (goal.packed) {
    if (used_records >= 64) return finishGoal(repo, goal)
    // Only return scratch if there is already room. Do not recursively plan
    // another compaction or allocate a Pack for displaced records.
    const next = db.prepare(`SELECT s.blob_id,b.size FROM blob_pack_move_scratch s
      JOIN blobs b ON b.id=s.blob_id WHERE s.goal=? ORDER BY b.size DESC LIMIT 1`).get(goal.id)
    if (!next) return finishGoal(repo, goal)
    const id = String(next.blob_id)
    await blobs.with_blob_lock(id, async () => {
      const file = looseFile(repo.blob_store, purpose, id)
      if (file && record_length(file.size) <= remaining && await packLoose(repo, purpose, file, goal)) return
      db.prepare('DELETE FROM blob_pack_move_scratch WHERE goal=? AND blob_id=?').run(goal.id, id)
    })
    return
  }
  const file = looseFile(repo.blob_store, purpose, blob_id)
  if (!file || file.size !== size
    || blobs.pack.entries_for_blob(blob_id).some(e => e.purpose === purpose)) return finishGoal(repo, goal)
  // A failed publication can consume the last credit. The canonical loose
  // copy remains readable; even C must not write an uncharged extra record.
  if (used_records >= 64 || record_length(size) > remaining) return finishGoal(repo, goal)
  const step = blobs.pack.find_available_segment(purpose, record_length(size))
    ? undefined : planPackMove(db, purpose, size, used_bytes, used_records)?.steps[0]
  if (!step || step.source.blob_id === blob_id) {
    // A concurrent upload can consume the planned hole. Use first fit / C,
    // charging the final publication without displacing any more live data.
    if (!await packLoose(repo, purpose, file, goal)
      || !db.prepare('SELECT 1 FROM blob_pack_move_scratch WHERE goal=?').get(goal.id)) finishGoal(repo, goal)
    return
  }
  if (!await verifiedLoose(repo, file)) return finishGoal(repo, goal)
  await displace(repo, goal, file, step.source, step.destination)
}

/** One bounded relocation per maintenance turn. Pinned cleanups and retired
 * goals remain durable, but do not spin the fast timer or block other work. */
export async function processPendingPackMove(repo: V3Repository): Promise<boolean> {
  repo.blob_health.assert_available()
  const { db } = repo
  await recoverStages(repo)
  const cleanup = (db.prepare(`${CLEANUPS} LIMIT 32`).all() as Cleanup[])
    .find(row => !repo.blob_store.inUse(row.blob_id))
  if (cleanup) await retryCleanup(repo, cleanup)
  const next = db.prepare(`SELECT * FROM blob_pack_pending_moves WHERE waiting_for IS NULL
    AND purpose IN (SELECT value FROM json_each(?)) AND payload_size <= ? ORDER BY id LIMIT 1`)
  const find = () => next.get(JSON.stringify(repo.pack_config.purposes), getPackThresholdBytes(db)) as MoveGoal | undefined
  const goal = find()
  if (goal) await repo.blobs.with_blob_lock(goal.blob_id, () => runGoal(repo, goal))
  return !!find() || !!cleanup && !!db.prepare('SELECT 1 FROM blob_pack_move_cleanup').get()
}
