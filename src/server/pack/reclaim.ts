import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { PACK_FILE_BYTES, PACK_HEADER_BYTES } from '../../shared/blob-pack'
import type { BlobStore } from '../blob-store'
import { with_v3_transaction, type V3Database } from '../db'
import { refresh_blob_gc_stats } from '../gc/stats'
import type { V3Repository } from '../repo/repository'
import { decode_pack_header } from './format'

type Deletion = { pack_id: string; purpose: string; committed: number }

function files(store: BlobStore, row: Deletion) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(row.pack_id)) {
    throw new Error('空 Pack 清理日志 ID 无效')
  }
  const directory = path.join(store.write_root(row.purpose), '.packs')
  if (!fs.lstatSync(directory).isDirectory()) throw new Error(`Pack 目录异常：${directory}`)
  const original = path.join(directory, `${row.pack_id}.pack`)
  return { directory, original, staged: `${original}.deleting` }
}

function syncDirectory(dir: string) {
  const fd = fs.openSync(dir, fs.constants.O_RDONLY)
  try { fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
}

function checkFile(file: string, id: string) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!stat) return false
  if (!stat.isFile() || stat.size !== PACK_FILE_BYTES) throw new Error(`空 Pack 回收文件异常：${file}`)
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
  try {
    const bytes = Buffer.alloc(PACK_HEADER_BYTES)
    if (fs.readSync(fd, bytes, 0, bytes.length, 0) !== bytes.length || decode_pack_header(bytes, id).issues.length) {
      throw new Error(`空 Pack 回收文件身份不一致：${file}`)
    }
  } finally { fs.closeSync(fd) }
  return true
}

// The journal is separate from blob_packs: a committed row outlives the
// registration. Never infer a deletion from a filename or an empty file alone.
function finish(db: V3Database, store: BlobStore, row: Deletion) {
  const { directory, original, staged } = files(store, row)
  const pack = db.prepare('SELECT purpose FROM blob_packs WHERE id=?').get(row.pack_id)
  const live = checkFile(original, row.pack_id)
  const pending = checkFile(staged, row.pack_id)
  if (row.committed) {
    if (pack || live) throw new Error(`已提交的空 Pack 删除与现有登记冲突：${row.pack_id}`)
    if (pending) fs.unlinkSync(staged)
  } else {
    if (pack?.purpose !== row.purpose || live === pending) {
      throw new Error(`未提交的空 Pack 删除无法安全恢复：${row.pack_id}`)
    }
    if (pending) fs.renameSync(staged, original)
  }
  syncDirectory(directory)
  db.prepare('DELETE FROM blob_pack_deletions WHERE pack_id=?').run(row.pack_id)
}

export function recoverPackDeletions(db: V3Database, store: BlobStore) {
  if (!db.prepare(`SELECT 1 FROM sqlite_schema WHERE name='blob_pack_deletions'`).get()) return
  for (const row of db.prepare('SELECT * FROM blob_pack_deletions').all() as Deletion[]) {
    finish(db, store, row)
  }
}

const EMPTY = `NOT EXISTS (SELECT 1 FROM blob_pack_entries WHERE pack_id=p.id)
  AND NOT EXISTS (SELECT 1 FROM blob_pack_retired_segments WHERE pack_id=p.id)
  AND EXISTS (SELECT 1 FROM blob_pack_available_segments
    WHERE pack_id=p.id AND offset=${PACK_HEADER_BYTES} AND length=${PACK_FILE_BYTES - PACK_HEADER_BYTES})`

export async function reclaimEmptyPacks(repo: V3Repository, signal: AbortSignal) {
  const { db, blob_store, blobs: { pack } } = repo
  const candidates = db.prepare(`SELECT id FROM blob_packs p WHERE ${EMPTY}`).all()
  const check = db.prepare(`SELECT id AS pack_id, purpose, 0 AS committed FROM blob_packs p
    WHERE id=? AND ${EMPTY}`)
  let changed = false
  try {
    for (const candidate of candidates) {
      const id = String(candidate.id)
      signal.throwIfAborted()
      await pack.with_lock(id, async () => {
        if (repo.is_locked() || pack.has_pack_readers(id) || !check.get(id)) return
        await pack.assert_registered_pack_healthy(id, { operation: 'clean', require_layout: true })
        signal.throwIfAborted()
        const row = check.get(id) as Deletion | undefined
        if (!row || repo.is_locked() || pack.has_pack_readers(id)) return
        // No await between the final check, rename and unregister. Writers
        // that already selected this segment will recheck it under this lock.
        const { directory, original, staged } = files(blob_store, row)
        if (fs.lstatSync(staged, { throwIfNoEntry: false })) throw new Error(`回收暂存文件冲突：${staged}`)
        db.prepare('INSERT INTO blob_pack_deletions VALUES (?, ?, 0)').run(id, row.purpose)
        try {
          fs.renameSync(original, staged)
          syncDirectory(directory)
          with_v3_transaction(db, () => {
            if (!check.get(id)) throw new Error('Pack 已不为空')
            db.prepare('DELETE FROM blob_pack_available_segments WHERE pack_id=?').run(id)
            db.prepare('DELETE FROM blob_pack_gc_entries WHERE pack_id=?').run(id)
            db.prepare('DELETE FROM blob_pack_gc_files WHERE pack_id=?').run(id)
            db.prepare('DELETE FROM blob_packs WHERE id=?').run(id)
            db.prepare('UPDATE blob_pack_deletions SET committed=1 WHERE pack_id=?').run(id)
            db.prepare('UPDATE blob_gc_state SET scan=?').run(randomUUID())
          })
          row.committed = 1
          changed = true
        } finally {
          finish(db, blob_store, row)
        }
      })
    }
  } finally {
    if (changed) with_v3_transaction(db, () => refresh_blob_gc_stats(db))
  }
}
