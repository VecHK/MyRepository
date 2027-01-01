import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'
import { createBackup, restoreBackup, verifyBackup } from '../../../src/server/backup'
import { appendFileEntry, type Manifest, writeManifest } from '../../../src/server/backup-files'
import { migrateSchema } from '../../../src/server/commands/migrate-schema'
import { load_v3_config } from '../../../src/server/config'
import { V8_SCHEMA_SQL } from '../../../src/server/schema'
import { open_v3_storage, v3_paths, write_v3_version } from '../../../src/server/storage'
import { write_test_runtime_config } from './blob-storage-fixture'

test('a full manifest page spills to disk and is verified before using its paths', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mr-backup-page-'))
  try {
    const manifest: Manifest = {
      format: 'myrepository-backup-1', storage_version: 4, schema_version: 9,
      created_at: new Date().toISOString(), directories: [], files: [], parts: [],
    }
    for (let i = 0; i < 2048; i++) {
      await appendFileEntry(root, manifest, { path: `a/${i}`, size: 123, sha256: 'a'.repeat(64) })
    }
    expect(manifest.parts).toHaveLength(1)
    expect(manifest.files).toHaveLength(0)
    await writeManifest(root, manifest)
    await fs.appendFile(path.join(root, 'manifest.0.json'), ' ')
    await expect(verifyBackup(root)).rejects.toThrow('清单分片 SHA-256')
  } finally { await fs.rm(root, { recursive: true, force: true }) }
})

test('a watch restart cannot upgrade v8; rehearse the explicit migration on the restored cold copy', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mr-offline-'))
  try {
    const storage = path.join(root, 'source')
    const config = await load_v3_config(await write_test_runtime_config(root, storage))
    await fs.mkdir(path.join(config.blob_storage_path, 'source'), { recursive: true })
    write_v3_version(storage)
    const old = new DatabaseSync(v3_paths(storage).db_path)
    try {
      old.exec(V8_SCHEMA_SQL)
      old.exec(`PRAGMA user_version=8;
        INSERT INTO items(id,role,kind,title,attributes,create_date,update_date)
        VALUES(41,'entity','collection','before upgrade','{}',1,2)`)
    } finally { old.close() }
    expect(() => open_v3_storage(storage)).toThrow(/离线升级/)
    const snapshot = await createBackup(config, path.join(root, 'cold'))
    const restored = await restoreBackup(snapshot.path, path.join(root, 'restored'))
    const args = ['--config', restored.config]
    expect(await migrateSchema(args)).toContain('v8')
    expect(await migrateSchema([...args, '--apply'])).toContain('v8 → v9')
    const upgraded = open_v3_storage(restored.path)
    try {
      expect(upgraded.prepare('SELECT id, length(global_id) n FROM items').get()).toEqual({ id: 41, n: 16 })
      expect(upgraded.prepare("SELECT seq FROM sqlite_sequence WHERE name='items'").get()?.seq).toBe(41)
    } finally { upgraded.close() }
    expect(() => open_v3_storage(storage)).toThrow(/离线升级/)
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})
