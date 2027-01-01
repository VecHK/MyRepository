import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { PACK_FILE_BYTES, PACK_HEADER_BYTES, PACK_RECORD_HEADER_BYTES } from '../shared/blob-pack'
import { type BackupIndex, type Manifest, exists, MARKER } from './backup-files'
import { BlobStore, assert_no_blob_location_conflicts, is_valid_purpose } from './blob-store'
import type { V3ServerConfig } from './config'
import { check_v3_database, ensure_schema_objects } from './db'
import { inventoryRoots } from './gc/files'
import { refresh_blob_gc_stats } from './gc/stats'
import { decode_pack_header, decode_record_header, PACK_FORMAT_VERSION } from './pack/format'
import { pack_layout_issue } from './pack/layout'
import { V3_SCHEMA_VERSION } from './schema'
import { register_search_functions } from './search-fold'
import { v3_paths } from './storage'

/** Construct all destination paths locally. Never use an archived absolute path for I/O. */
export function relocatedConfig(storage_path: string, original: V3ServerConfig, version: number): V3ServerConfig {
  return {
    ...original,
    storage_path,
    blob_storage_path: path.join(storage_path, 'blobs'),
    blob_storage_locations: Object.fromEntries(
      (version === 3 ? [] : Object.keys(original.blob_storage_locations))
        .map(purpose => [purpose, path.join(storage_path, 'locations', purpose)]),
    ),
  }
}

function checkDatabase(db: DatabaseSync, version: number) {
  register_search_functions(db)
  if (version > V3_SCHEMA_VERSION || db.prepare('PRAGMA user_version').get()?.user_version !== version) {
    throw new Error(`SQLite schema 版本不匹配或不支持: ${version}`)
  }
  ensure_schema_objects(db)
  const { integrity, foreign_key_violations } = check_v3_database(db)
  if (integrity.length !== 1 || integrity[0] !== 'ok' || foreign_key_violations.length) {
    throw new Error(`SQLite 完整性或外键检查失败: ${integrity.join('; ')}`)
  }
}

// The normal deep-check job records incidents and updates metadata. A backup
// must instead be verifiable read-only, including prior schema revisions.
async function verifyPack(db: DatabaseSync, file: string, id: string) {
  const issue = pack_layout_issue(db, id)
  if (issue) throw new Error(`${id}: ${issue}`)
  const handle = await fs.open(file, 'r')
  try {
    const header = Buffer.alloc(PACK_HEADER_BYTES)
    if ((await handle.read(header, 0, header.length, 0)).bytesRead !== header.length
      || decode_pack_header(header, id).issues.length) throw new Error(`Pack 头异常: ${id}`)
    const entries = db.prepare(`SELECT e.*, b.size FROM blob_pack_entries e JOIN blobs b ON b.id=e.blob_id
      WHERE e.pack_id=? ORDER BY e.record_offset`)
    const buffer = Buffer.allocUnsafe(1024 * 1024)
    for (const row of entries.iterate(id)) {
      const offset = Number(row.record_offset)
      const length = Number(row.payload_length)
      const raw = buffer.subarray(0, PACK_RECORD_HEADER_BYTES)
      const read = await handle.read(raw, 0, raw.length, offset)
      const { header: record, issues } = decode_record_header(raw)
      if (read.bytesRead !== raw.length || issues.length || !record || record.blob_id !== row.blob_id
        || record.record_bytes !== row.record_length || record.payload_bytes !== length
        || row.size !== length || row.payload_offset !== offset + raw.length) {
        throw new Error(`Pack 记录异常: ${id}@${offset}`)
      }
      const hash = createHash('sha256')
      for (let pos = 0; pos < length;) {
        const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, length - pos), offset + raw.length + pos)
        if (!bytesRead) throw new Error(`Pack 截断: ${id}`)
        hash.update(buffer.subarray(0, bytesRead))
        pos += bytesRead
      }
      if (hash.digest('hex') !== row.blob_id) throw new Error(`Pack 内容 SHA-256 不符: ${row.blob_id}`)
    }
  } finally { await handle.close() }
}

export async function validateSnapshot(root: string, original: V3ServerConfig, manifest: Manifest, files: BackupIndex) {
  const { storage_version, schema_version } = manifest
  const config = relocatedConfig(path.join(root, 'storage'), original, storage_version)
  const directories = new Set(manifest.directories)
  const expected = new Set(['storage/version.json', 'storage/myrepository.db', 'source-config.json',
    'myrepository.local.yaml', 'RESTORE.txt'])
  for (const file of expected) {
    if (!files.get(file)) throw new Error(`缺少备份文件: ${file}`)
  }
  expected.add(`storage/${MARKER}`)
  const paths = v3_paths(config.storage_path)
  if (JSON.parse(await fs.readFile(paths.version_path, 'utf8')) !== storage_version) throw new Error('存储版本不匹配')
  assert_no_blob_location_conflicts(config)
  const store = new BlobStore(config)
  const locations = storage_version === 3
    ? [{ root: config.blob_storage_path, purpose: 'source' }]
    : await store.read_locations()
  const prefixes = new Map(locations.map(loc => [loc.purpose, path.relative(root, loc.root).split(path.sep).join('/')]))
  for (const prefix of prefixes.values()) {
    if (!directories.has(prefix)) throw new Error(`缺少 Blob 根目录: ${prefix}`)
  }
  for (const file of files.values()) {
    if (expected.has(file.path)) continue
    if (!file.path.startsWith('storage/blobs/') && !file.path.startsWith('storage/locations/')) {
      throw new Error(`备份路径不合法: ${file.path}`)
    }
    const match = /^(.*)\/([a-f0-9]{2})\/([a-f0-9]{2})\/([a-f0-9]{64})$/.exec(file.path)
    if (!match || !match[4].startsWith(match[2] + match[3])) continue
    if (match[4] !== file.sha256) throw new Error(`Blob SHA-256 不符: ${file.path}`)
    if (prefixes.get(path.posix.basename(match[1])) === match[1]
      || (storage_version === 3 && match[1] === 'storage/blobs')) files.addLoose(file.sha256, file.size)
  }
  const db = new DatabaseSync(paths.db_path, { readOnly: true })
  try {
    checkDatabase(db, schema_version)
    if (schema_version >= 4) {
      const oldStore = new BlobStore(original)
      const roots = new Map([...prefixes].map(([purpose, prefix]) => [oldStore.write_root(purpose), prefix]))
      for (const row of db.prepare('SELECT * FROM blob_gc_pending').iterate()) {
        const prefix = roots.get(String(row.root))
        if (!prefix || !/^[a-f0-9]{32}$/.test(String(row.candidate))) throw new Error('无法映射 GC 暂存记录')
        const staged = files.get(`${prefix}/.myrepository-gc/${row.candidate}`)
        if (!row.committed && staged) {
          if (staged.sha256 !== row.blob_id || staged.size !== row.size) throw new Error('GC 暂存文件校验失败')
          files.addLoose(staged.sha256, staged.size)
        }
      }
    }
    if (schema_version >= 7) {
      for (const pack of db.prepare('SELECT * FROM blob_packs').iterate()) {
        const id = String(pack.id)
        const prefix = prefixes.get(String(pack.purpose))
        let name = `${prefix}/.packs/${id}.pack`
        if (schema_version >= 9 && !files.get(name) &&
          db.prepare('SELECT 1 FROM blob_pack_deletions WHERE pack_id=? AND purpose=? AND committed=0')
            .get(id, pack.purpose)) name += '.deleting'
        if (!prefix || !/^[a-f0-9-]{36}$/.test(id) || pack.format_version !== PACK_FORMAT_VERSION
          || files.get(name)?.size !== PACK_FILE_BYTES) throw new Error(`Pack 缺失或格式异常: ${id}`)
        await verifyPack(db, path.join(root, name), id)
      }
    }
    const notPacked = schema_version < 7 ? '' : 'WHERE NOT EXISTS (SELECT 1 FROM blob_pack_entries e WHERE e.blob_id=b.id)'
    for (const row of db.prepare(`SELECT id,size FROM blobs b ${notPacked}`).iterate()) {
      if (files.looseSize(String(row.id)) !== row.size) throw new Error(`Blob 缺失或大小不匹配: ${row.id}`)
    }
  } finally { db.close() }
}

/** Scan keys, signatures and inode identities cannot be replayed on another disk. */
export async function rebaseRestoredDatabase(
  original: V3ServerConfig, config: V3ServerConfig, final: V3ServerConfig, manifest: Manifest,
) {
  const version = manifest.schema_version
  const roots = version >= 4 && manifest.storage_version === 4 ? await inventoryRoots(new BlobStore(config)) : []
  const finalStore = new BlobStore(final)
  for (const root of roots) root.root = finalStore.write_root(root.purpose)
  const oldStore = new BlobStore(original)
  const rebase = (file: string) => {
    for (const { purpose, root } of roots) {
      if (!is_valid_purpose(purpose)) continue
      const old = oldStore.write_root(purpose)
      if (file === old || file.startsWith(old + path.sep)) return root + file.slice(old.length)
    }
    return null
  }
  const db = new DatabaseSync(v3_paths(config.storage_path).db_path)
  try {
    db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE')
    if (version >= 4) {
      const update = db.prepare('UPDATE blob_gc_pending SET root=? WHERE candidate=?')
      for (const row of db.prepare('SELECT root,candidate FROM blob_gc_pending').all()) {
        const target = rebase(String(row.root))
        if (!target) throw new Error('无法映射 GC 暂存目录')
        update.run(target, row.candidate)
      }
      db.exec('DELETE FROM blob_gc_files')
      db.prepare(`UPDATE blob_gc_state SET scan='', scanned_at=NULL, roots=?, error=NULL`).run(JSON.stringify(roots))
      if (version >= 7) {
        db.exec(`DELETE FROM blob_pack_gc_files; DELETE FROM blob_pack_gc_entries;
          DELETE FROM blob_pack_check_state; INSERT INTO blob_pack_check_state(id) VALUES(1)`)
        if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='blob_pack_move_staging'").get()) {
          // A copied inode cannot authorize an unlink at the new location.
          db.exec('DELETE FROM blob_pack_move_cleanup')
          const updateStage = db.prepare('UPDATE blob_pack_move_staging SET root=? WHERE token=?')
          for (const row of db.prepare('SELECT token,root FROM blob_pack_move_staging').all()) {
            const target = rebase(String(row.root))
            if (!target) throw new Error('无法映射 Pack 暂存目录')
            updateStage.run(target, row.token)
          }
        }
      }
      if (version >= 5) refresh_blob_gc_stats(db)
      if (version >= 8) {
        const updatePath = db.prepare('UPDATE blob_integrity_incidents SET path=? WHERE id=?')
        for (const row of db.prepare('SELECT id,path FROM blob_integrity_incidents WHERE path IS NOT NULL').all()) {
          updatePath.run(rebase(String(row.path)), row.id)
        }
      }
    }
    checkDatabase(db, version)
    db.exec('COMMIT')
  } finally { db.close() }
  const file = path.join(config.storage_path, MARKER)
  if (await exists(file)) {
    const text = await fs.readFile(file, 'utf8')
    let marker
    // An unreadable marker itself latches a storage fault on startup. Preserve
    // its original bytes instead of unblocking or making recovery impossible.
    try { marker = JSON.parse(text) } catch { return }
    if (typeof marker?.fault?.path === 'string') {
      marker.fault.path = rebase(marker.fault.path)
      await fs.writeFile(file, JSON.stringify(marker), { flush: true })
    }
  }
}
