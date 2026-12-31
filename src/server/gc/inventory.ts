import { randomUUID } from 'node:crypto'
import { setImmediate as yieldTurn } from 'node:timers/promises'
import { formatBlobId, parseBlobId } from '../../shared/blob-id'
import { GC_DAY, type GcFilter, type GcHistory } from '../../shared/blob-gc'
import { with_v3_transaction, type V3Database } from '../db'
import type { V3Repository } from '../repo/repository'
import { checkRoots, hashMatches, inventoryRoots, shards, type Root } from './files'
import { collect_pack_inventory } from '../pack/scan'
import {
  flushBlobReferences,
  reconcileOrphans,
  unreferenced_blob_predicate,
} from './references'
import { refresh_blob_gc_stats } from './stats'

export type ScanState = { scan: string; scanned_at: number | null; roots: string; error: string | null; ready: number }
export function state(db: V3Database) {
  return db.prepare('SELECT * FROM blob_gc_state WHERE id=1').get() as ScanState
}

// Publish only a complete generation. A detached volume or interrupted traversal
// leaves the last successful inventory and the original clocks intact.
export async function scanFiles(repo: V3Repository, signal: AbortSignal, progress: (count: number) => void) {
  const { db, blob_store } = repo
  const roots = await inventoryRoots(blob_store)
  const previous: Root[] = JSON.parse(state(db).roots)
  const root_replaced = previous.some(old => {
    const same_path = roots.find(current => current.root === old.root)
    if (same_path !== undefined) return same_path.identity !== old.identity
    return !roots.some(current => current.purpose === old.purpose)
  })
  if (root_replaced) {
    throw new Error('上次扫描的存储位置缺失或已被替换，请检查磁盘和存储配置')
  }
  db.exec(`CREATE TEMP TABLE gc_scan(root TEXT, purpose TEXT, blob_id TEXT, signature TEXT, size INTEGER, issue TEXT,
    PRIMARY KEY(root,blob_id)); CREATE INDEX temp.gc_scan_hash ON gc_scan(blob_id)`)
  try {
    const insert = db.prepare('INSERT INTO gc_scan VALUES(?,?,?,?,?,?)')
    const known = db.prepare(`SELECT EXISTS(SELECT 1 FROM blobs WHERE id=?) AS registered,
      (SELECT issue FROM blob_gc_files WHERE root=? AND blob_id=? AND signature=?) AS issue`)
    let count = 0
    for (const location of roots) {
      for await (const file of shards(blob_store, location, signal)) {
        const entry = known.get(file.blob_id, file.root, file.blob_id, file.signature)!
        let issue = entry.issue === '哈希不符' ? '哈希不符' : null
        if (!entry.registered && !entry.issue && !blob_store.inUse(file.blob_id)) {
          try {
            if (!await hashMatches(blob_store, file, signal)) issue = '哈希不符'
          } catch (error) {
            if (signal.aborted) throw error
            issue = `读取失败: ${error instanceof Error ? error.message : String(error)}`
          }
        }
        insert.run(file.root, location.purpose, file.blob_id, file.signature, file.size, issue)
        if (++count % 128 === 0) {
          progress(count)
          await yieldTurn()
          signal.throwIfAborted()
        }
      }
    }
    progress(count)
    signal.throwIfAborted()
    const pack_inventory = await collect_pack_inventory(repo)
    signal.throwIfAborted()
    checkRoots(roots)
    if (repo.is_locked()) throw new Error('批量操作进行中，请稍后重新扫描')
    with_v3_transaction(db, () => {
      flushBlobReferences(db)
      const now = Date.now()
      db.exec(`DELETE FROM blob_unreferenced WHERE blob_id IN (
          SELECT s.blob_id FROM gc_scan s LEFT JOIN blob_gc_files f USING(root,blob_id)
          WHERE f.signature<>s.signature OR (f.signature IS NULL AND
            NOT EXISTS (SELECT 1 FROM blobs WHERE id=s.blob_id))
        ) OR (NOT EXISTS (SELECT 1 FROM blobs b WHERE b.id=blob_unreferenced.blob_id)
          AND NOT EXISTS (SELECT 1 FROM gc_scan s WHERE s.blob_id=blob_unreferenced.blob_id));`)
      reconcileOrphans(db)
      db.prepare(`INSERT OR IGNORE INTO blob_unreferenced
        SELECT s.blob_id, ? FROM gc_scan s
        WHERE ${unreferenced_blob_predicate('s.blob_id')}`).run(now)
      db.exec(`DELETE FROM blob_gc_files;
        INSERT INTO blob_gc_files(root,purpose,blob_id,signature,size,issue,candidate)
        SELECT s.root,s.purpose,s.blob_id,s.signature,s.size,
          CASE WHEN s.issue IS NOT NULL THEN s.issue WHEN b.size<>s.size THEN '大小异常' WHEN b.id IS NULL THEN '未登记' END,
          CASE WHEN s.issue IS NULL AND o.since IS NOT NULL AND (b.id IS NULL OR b.size=s.size) THEN lower(hex(randomblob(16))) END
        FROM gc_scan s LEFT JOIN blobs b ON s.blob_id=b.id LEFT JOIN blob_unreferenced o ON s.blob_id=o.blob_id;
        INSERT INTO blob_gc_files(root,purpose,blob_id,signature,size,issue)
        SELECT '', 'missing', id, '', 0, '文件缺失' FROM (
          SELECT id FROM blobs UNION SELECT blob_id FROM blob_references
        ) AS known WHERE NOT EXISTS (SELECT 1 FROM gc_scan s WHERE s.blob_id=known.id)
          AND NOT EXISTS (SELECT 1 FROM blob_pack_entries e WHERE e.blob_id=known.id)`)
      db.exec('DELETE FROM blob_pack_gc_files; DELETE FROM blob_pack_gc_entries;')
      const insert_pack_file = db.prepare(`INSERT INTO blob_pack_gc_files(
        pack_id, purpose, registered, present, size, signature, issue
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      for (const file of pack_inventory.files) {
        insert_pack_file.run(
          file.pack_id,
          file.purpose,
          Number(file.registered),
          Number(file.present),
          file.size,
          file.signature,
          file.issue,
        )
      }
      const insert_pack_entry = db.prepare(`INSERT INTO blob_pack_gc_entries(
        location_id, pack_id, blob_id, purpose, record_length, payload_length, issue
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      for (const entry of pack_inventory.entries) {
        insert_pack_entry.run(
          entry.location_id,
          entry.pack_id,
          entry.blob_id,
          entry.purpose,
          entry.record_length,
          entry.payload_length,
          entry.issue,
        )
      }
      db.exec(`
        UPDATE blob_pack_gc_entries SET issue = 'Blob 未登记'
        WHERE issue IS NULL AND NOT EXISTS (SELECT 1 FROM blobs b WHERE b.id=blob_pack_gc_entries.blob_id);
        UPDATE blob_pack_gc_entries SET issue = '大小异常'
        WHERE issue IS NULL AND EXISTS (
          SELECT 1 FROM blobs b WHERE b.id=blob_pack_gc_entries.blob_id AND b.size<>payload_length
        );
        UPDATE blob_pack_gc_entries SET candidate = lower(hex(randomblob(16)))
        WHERE issue IS NULL AND blob_id IN (SELECT blob_id FROM blob_unreferenced);
      `)
      db.prepare('UPDATE blob_gc_state SET scan=?, scanned_at=?, roots=?, error=NULL WHERE id=1')
        .run(randomUUID(), now, JSON.stringify(roots))
      refresh_blob_gc_stats(db)
    })
    return roots
  } finally {
    db.exec('DROP TABLE temp.gc_scan')
  }
}

export function counts(db: V3Database) {
  return db.prepare(`SELECT registered_count AS registered, registered_bytes,
    file_count AS files, file_bytes AS bytes, unused_count AS unused,
    unused_bytes, issue_count AS issues FROM blob_stats WHERE id=1`).get() as {
    registered: number; registered_bytes: number; files: number; bytes: number;
    unused: number; unused_bytes: number; issues: number
  }
}

export function matchingFiles(db: V3Database, filter: GcFilter, asOf: number) {
  const where = [filter.tab === 'issues' ? 'f.issue IS NOT NULL' : 'f.candidate IS NOT NULL']
  const params: (number | string)[] = []
  if (filter.purpose) {
    where.push('f.purpose=?')
    params.push(filter.purpose)
  }
  if (filter.registered !== undefined) {
    if (filter.tab === 'issues') {
      where.push(`(CASE WHEN f.kind='pack-file' THEN f.file_registered ELSE b.id IS NOT NULL END)=?`)
      params.push(filter.registered ? 1 : 0)
    } else {
      where.push(filter.registered ? 'b.id IS NOT NULL' : 'b.id IS NULL')
    }
  }
  if (filter.min_days) {
    where.push('o.since<=?')
    params.push(asOf - filter.min_days * GC_DAY)
  }
  // Pack file-level anomalies (unregistered/missing/size/header/layout) are
  // counted in issue_count; include them in the issues list too so the badge
  // and the rows agree. They have no Blob ID or cleanup candidate.
  const locations = filter.tab === 'issues'
    ? `(SELECT kind, location_key, root, purpose, blob_id, size, signature, issue, candidate,
          pack_id, location_id, record_length, NULL AS file_registered
        FROM blob_gc_locations
      UNION ALL
      SELECT 'pack-file', 'pack-file:' || pack_id, '', purpose, NULL, size, signature, issue,
        NULL, pack_id, NULL, NULL, registered
        FROM blob_pack_gc_files WHERE issue IS NOT NULL)`
    : 'blob_gc_locations'
  const registered_expr = filter.tab === 'issues'
    ? `(CASE WHEN f.kind='pack-file' THEN f.file_registered ELSE b.id IS NOT NULL END)`
    : 'b.id IS NOT NULL'
  const from = `FROM ${locations} f LEFT JOIN blob_unreferenced o USING(blob_id)
    LEFT JOIN blobs b ON b.id=f.blob_id WHERE ${where.join(' AND ')}`
  const order = { largest: 'f.size DESC', smallest: 'f.size', oldest: 'o.since', newest: 'o.since DESC' }[filter.order]
  const select = `SELECT f.*,o.since,${registered_expr} AS registered ${from}
    ORDER BY ${order}, f.blob_id,f.location_key`
  return {
    rows: db.prepare(select + ' LIMIT ? OFFSET ?'), params, from,
    totals: db.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(f.size),0) AS bytes ${from}`),
  }
}

export function listCandidates(db: V3Database, filter: GcFilter, page: number, asOf: number) {
  const { rows, params, totals } = matchingFiles(db, filter, asOf)
  const summary = totals.get(...params) as { total: number; bytes: number }
  return {
    scan: state(db).scan, ...summary,
    rows: rows.all(...params, 50, page * 50).map(row => ({
      blob_id: row.blob_id === null || row.blob_id === undefined ? null : formatBlobId(String(row.blob_id)),
      purpose: String(row.purpose), size: Number(row.size),
      issue: row.issue as string | null, registered: !!row.registered, since: row.since as number | null,
      key: row.candidate as string | null, kind: String(row.kind),
      pack_id: row.pack_id as string | null, location_id: row.location_id as number | null,
      record_length: row.record_length as number | null,
    })),
  }
}

export function references(repo: V3Repository, value: string, page: number) {
  const id = parseBlobId(value)
  if (!id) throw new Error('请输入完整的 Blob ID')
  const db = repo.db
  with_v3_transaction(db, () => flushBlobReferences(db))
  const sources = `FROM (SELECT DISTINCT item_id,source FROM blob_uses WHERE blob_id=?) u JOIN items i ON u.item_id=i.id`
  const meta = repo.get_blob_meta(id)
  return {
    blob_id: formatBlobId(id), mime: meta?.mime, size: meta?.size,
    locations: db.prepare(`SELECT DISTINCT purpose FROM blob_gc_locations
      WHERE blob_id=? AND (kind='pack' OR root<>'')`).all(id).map(r => String(r.purpose)),
    total: Number(db.prepare(`SELECT COUNT(*) AS n ${sources}`).get(id)?.n),
    rows: db.prepare(`SELECT i.id,i.title,i.role,u.source ${sources} ORDER BY i.id,u.source LIMIT 50 OFFSET ?`)
      .all(id, page * 50) as { id: number; title: string; role: string; source: string }[],
  }
}

export function history(db: V3Database, page: number) {
  return db.prepare('SELECT * FROM blob_gc_history ORDER BY id DESC LIMIT 50 OFFSET ?').all(page * 50) as GcHistory[]
}
