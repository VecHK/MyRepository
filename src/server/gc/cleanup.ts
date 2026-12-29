import fs from 'node:fs'
import { setImmediate as yieldTurn } from 'node:timers/promises'
import { cleanupAt, type GcSelection } from '../../shared/blob-gc'
import { with_v3_transaction } from '../db'
import type { V3Repository } from '../repo/repository'
import {
  checkRoots, hashMatches, hasOtherCopy, inventoryRoots, shardPath, stagedPath,
  unchangedShard, verifyHash, type DiskFile, type Root,
} from './files'
import { matchingFiles, state } from './inventory'
import { gcPolicy } from './policy'
import { flushBlobReferences, unreferenced_blob_predicate } from './references'
import { refresh_blob_gc_stats } from './stats'

type Candidate = DiskFile & { candidate: string; since: number }
type Pending = { root: string; candidate: string; blob_id: string; size: number; job: number; committed: number }

function allowed(repo: V3Repository, file: Candidate, automatic: boolean) {
  if (repo.is_locked() || repo.blob_store.inUse(file.blob_id)) return false
  if (!automatic) return true
  const due = cleanupAt(file.since, gcPolicy(repo.db).policy)
  return due !== null && due <= Date.now()
}

function complete(repo: V3Repository, record: Pending) {
  const { db, blob_store } = repo
  const { root, candidate, blob_id, job, committed } = record
  const staged = stagedPath(root, candidate)
  const info = fs.lstatSync(staged, { throwIfNoEntry: false })
  if (info && !info.isFile()) throw new Error('暂存文件异常')
  if (info && committed) fs.unlinkSync(staged)
  if (info && !committed) {
    const target = shardPath(blob_store, root, blob_id)
    if (fs.lstatSync(target, { throwIfNoEntry: false })) throw new Error('恢复目标已存在，请检查暂存文件')
    fs.renameSync(staged, target)
  }
  with_v3_transaction(db, () => {
    db.prepare('DELETE FROM blob_gc_pending WHERE candidate=?').run(candidate)
    if (committed) db.prepare('UPDATE blob_gc_history SET removed=removed+1,bytes=bytes+? WHERE id=?').run(record.size, job)
  })
}

export async function recoverCleanup(repo: V3Repository) {
  const { db } = repo
  const pending = db.prepare('SELECT * FROM blob_gc_pending').all() as Pending[]
  if (pending.length) {
    const roots = await inventoryRoots(repo.blob_store)
    const previous: Root[] = JSON.parse(state(db).roots)
    for (const record of pending) {
      const root = roots.find(entry => entry.root === record.root)
      if (!root || !previous.some(old => old.root === root.root && old.identity === root.identity)) {
        throw new Error('清理中断，等待原存储位置恢复')
      }
      const staged = stagedPath(record.root, record.candidate)
      const info = fs.lstatSync(staged, { throwIfNoEntry: false })
      if (info && (!info.isFile() || !await verifyHash(staged, record.blob_id, new AbortController().signal))) {
        throw new Error('清理暂存文件校验失败，请检查存储位置')
      }
      checkRoots(roots)
      complete(repo, record)
    }
  }
  db.prepare('UPDATE blob_gc_history SET finished_at=?,failed=failed+1 WHERE finished_at IS NULL').run(Date.now())
}

/** No asynchronous I/O between the final reference check and the rename.
 * A committed journal entry means finish unlinking; an uncommitted one means restore. */
function commitFile(repo: V3Repository, roots: Root[], file: Candidate, job: number, automatic: boolean) {
  const { db, blob_store } = repo
  const { candidate, root, blob_id, size } = file
  checkRoots(roots)
  if (!roots.some(entry => entry.root === root)) throw new Error('未知存储位置')
  const staged = stagedPath(root, candidate)
  if (fs.lstatSync(staged, { throwIfNoEntry: false })) throw new Error('暂存位置冲突')
  db.prepare('INSERT INTO blob_gc_pending(candidate,root,blob_id,size,job) VALUES(?,?,?,?,?)')
    .run(candidate, root, blob_id, size, job)
  let committed = false
  try {
    committed = with_v3_transaction(db, () => {
      flushBlobReferences(db)
      const current = db.prepare(`SELECT 1 FROM blob_gc_files f JOIN blob_unreferenced o USING(blob_id)
        WHERE f.candidate=? AND o.since=? AND ${unreferenced_blob_predicate('f.blob_id')}
        AND (SELECT ready FROM blob_gc_state)=1`).get(candidate, file.since)
      if (!current || !allowed(repo, file, automatic)) return false
      fs.renameSync(unchangedShard(blob_store, file), staged)
      db.prepare('DELETE FROM blob_gc_files WHERE candidate=?').run(candidate)
      if (!hasOtherCopy(blob_store, roots, blob_id)) {
        db.prepare('DELETE FROM blobs WHERE id=?').run(blob_id)
        db.prepare('DELETE FROM blob_unreferenced WHERE blob_id=?').run(blob_id)
      }
      db.prepare('UPDATE blob_gc_pending SET committed=1 WHERE candidate=?').run(candidate)
      return true
    })
    return committed
  } finally {
    complete(repo, { candidate, root, blob_id, size, job, committed: Number(committed) })
  }
}

export async function cleanFiles(repo: V3Repository, selection: GcSelection, automatic: boolean,
  signal: AbortSignal, progress: (count: number) => void) {
  const { db, blob_store } = repo
  const roots = await inventoryRoots(blob_store)
  const snapshot = state(db)
  if (!snapshot.ready || snapshot.error || !selection.scan || selection.scan !== snapshot.scan
    || snapshot.roots !== JSON.stringify(roots)) throw new Error('扫描结果已失效，请重新扫描')
  if (selection.filter.tab !== 'unused') throw new Error('请从无引用文件中选择')
  const { from, params } = matchingFiles(db, selection.filter, selection.as_of)
  const job = Number(db.prepare('INSERT INTO blob_gc_history(mode,started_at) VALUES(?,?)')
    .run(automatic ? 'auto' : 'manual', Date.now()).lastInsertRowid)
  let count = 0
  let skipped = 0
  let failed = 0
  try {
    db.exec('CREATE TEMP TABLE gc_pick(candidate TEXT PRIMARY KEY)')
    const operator = selection.all ? 'NOT IN' : 'IN'
    db.prepare(`INSERT INTO gc_pick SELECT f.candidate ${from}
      AND f.candidate ${operator} (SELECT value FROM json_each(?))`).run(...params, JSON.stringify(selection.keys))
    if (!selection.all) skipped = new Set(selection.keys).size - Number(db.prepare('SELECT count(*) AS n FROM gc_pick').get()?.n)
    const batch = db.prepare(`SELECT p.rowid AS cursor,f.*,o.since FROM gc_pick p
      JOIN blob_gc_files f ON p.candidate=f.candidate JOIN blob_unreferenced o USING(blob_id)
      WHERE p.rowid>? ORDER BY p.rowid LIMIT 64`)
    let cursor = 0
    while (true) {
      const files = batch.all(cursor) as (Candidate & { cursor: number })[]
      if (!files.length) break
      for (const file of files) {
        signal.throwIfAborted()
        cursor = file.cursor
        progress(++count)
        if (!allowed(repo, file, automatic)) { skipped++; continue }
        try {
          if (!await hashMatches(blob_store, file, signal)) {
            db.prepare(`UPDATE blob_gc_files SET candidate=NULL,issue='哈希不符' WHERE candidate=?`).run(file.candidate)
            failed++
            continue
          }
          signal.throwIfAborted()
          if (!commitFile(repo, roots, file, job, automatic)) skipped++
        } catch (error) {
          failed++
          if (signal.aborted || db.prepare('SELECT 1 FROM blob_gc_pending').get()) throw error
          checkRoots(roots)
        }
      }
      await yieldTurn()
    }
  } finally {
    db.exec('DROP TABLE IF EXISTS temp.gc_pick')
    db.prepare('UPDATE blob_gc_history SET finished_at=?,skipped=?,failed=? WHERE id=?')
      .run(Date.now(), skipped, failed, job)
    with_v3_transaction(db, () => refresh_blob_gc_stats(db))
  }
}
