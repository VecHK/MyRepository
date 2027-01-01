import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { createBackup, restoreBackup, verifyBackup } from '../../../src/server/backup'
import { BlobStore, prepare_blob_storage } from '../../../src/server/blob-store'
import { runBackupCli } from '../../../src/server/commands/backup'
import { load_v3_config, type V3ServerConfig } from '../../../src/server/config'
import { inventoryRoots } from '../../../src/server/gc/files'
import { create_v3_storage, v3_paths } from '../../../src/server/storage'
import { acquireStorageLock } from '../../../src/server/storage-lock'
import { write_test_runtime_config } from './blob-storage-fixture'

let temp: string, output: string, target: string, configPath: string
let config: V3ServerConfig
let db: DatabaseSync

beforeEach(async () => {
  temp = await fs.mkdtemp(path.join(os.tmpdir(), 'myrepository-backup-'))
  output = path.join(temp, 'snapshot')
  target = path.join(temp, 'restored')
  const storage = path.join(temp, 'source')
  const external = path.join(temp, 'external')
  await fs.mkdir(external)
  configPath = await write_test_runtime_config(temp, storage, {
    blob_storage_path: path.join(storage, 'blobs'),
    blob_storage_locations: { derived: external },
  })
  config = await load_v3_config(configPath)
  db = create_v3_storage(storage)
  await prepare_blob_storage(config)
})

afterEach(async () => {
  if (db.isOpen) db.close()
  await fs.rm(temp, { recursive: true, force: true })
})

async function loose(purpose: string) {
  const store = new BlobStore(config)
  const meta = await store.write_bytes(Buffer.from(`content-${purpose}`),
    { mime: 'application/octet-stream', width: null, height: null }, purpose)
  db.prepare('INSERT INTO blobs(id,size,mime,create_date) VALUES(?,?,?,1)').run(meta.id, meta.size, meta.mime)
  return { ...meta, file: store.path_for_blob(store.write_root(purpose), meta.id) }
}

test('cold snapshot includes WAL, external roots, GC recovery and marker; restores into an existing empty directory', async () => {
  const root = config.blob_storage_locations.derived
  const meta = await loose('derived')
  await loose('source')
  const candidate = 'a'.repeat(32)
  await fs.mkdir(path.join(root, '.myrepository-gc'))
  await fs.rename(meta.file, path.join(root, '.myrepository-gc', candidate))
  db.prepare("UPDATE blob_gc_state SET roots=?,scan='old'").run(JSON.stringify(await inventoryRoots(new BlobStore(config))))
  db.exec("INSERT INTO blob_gc_history(id,started_at,mode) VALUES(1,1,'manual')")
  db.prepare('INSERT INTO blob_gc_pending(candidate,root,blob_id,size,job) VALUES(?,?,?,?,1)')
    .run(candidate, root, meta.id, meta.size)
  const marker = '.myrepository-blob-block.json'
  await fs.writeFile(path.join(config.storage_path, marker), JSON.stringify({ version: 1, fault: { path: meta.file } }))
  await fs.mkdir(path.join(root, '.packs'))
  await fs.writeFile(path.join(root, '.packs/unregistered.pack'), 'orphan')
  await runBackupCli(['create', '--config', configPath, '--out', output])
  const manifest = JSON.parse(await fs.readFile(path.join(output, 'manifest.json'), 'utf8'))
  expect(manifest.files.map((f: { path: string }) => f.path).join(',')).not.toMatch(/LOCK|-wal|-shm/)
  db.close()
  await fs.mkdir(target)
  await runBackupCli(['restore', '--backup', output, '--target', target])
  const restored = await load_v3_config(path.join(target, 'myrepository.local.yaml'))
  const newRoot = path.join(target, 'locations/derived')
  expect(restored.blob_storage_locations.derived).toBe(newRoot)
  expect(await fs.readFile(path.join(newRoot, '.packs/unregistered.pack'), 'utf8')).toBe('orphan')
  expect(await fs.readFile(path.join(target, marker), 'utf8')).toContain(newRoot)
  db = new DatabaseSync(v3_paths(target).db_path)
  expect(db.prepare('SELECT root FROM blob_gc_pending').get()?.root).toBe(newRoot)
  const state = db.prepare('SELECT scan,roots FROM blob_gc_state').get()!
  expect(state.scan).toBe('')
  expect(JSON.parse(String(state.roots))).toEqual(await inventoryRoots(new BlobStore(restored)))
  expect(db.prepare('SELECT count(*) n FROM blobs').get()?.n).toBe(2)
  await expect(restoreBackup(output, target)).rejects.toThrow(/空目录/)
  await expect(verifyBackup(output)).resolves.toMatchObject({ path: output })
})

test('backs up old SQLite schema without upgrading source, backup, or restore', async () => {
  db.exec('PRAGMA user_version=6')
  db.close()
  await expect(createBackup(config, output)).resolves.toMatchObject({ schema_version: 6 })
  await restoreBackup(output, target)
  for (const directory of [config.storage_path, path.join(output, 'storage'), target]) {
    db = new DatabaseSync(v3_paths(directory).db_path, { readOnly: true })
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(6)
    db.close()
  }
})

test('preserves legacy storage v3 shards without creating per-shard locks or running a layout migration', async () => {
  const { file, id } = await loose('source')
  db.close()
  const base = config.blob_storage_path
  await fs.writeFile(v3_paths(config.storage_path).version_path, '3')
  await fs.rename(path.join(base, 'source', id.slice(0, 2)), path.join(base, id.slice(0, 2)))
  await fs.rmdir(path.join(base, 'source'))
  await expect(createBackup(config, output)).resolves.toMatchObject({ storage_version: 3 })
  await restoreBackup(output, target)
  const shard = path.relative(path.join(base, 'source'), file)
  expect(await fs.readFile(path.join(target, 'blobs', shard), 'utf8')).toBe('content-source')
  expect(await fs.readFile(v3_paths(target).version_path, 'utf8')).toBe('3')
  expect(await fs.readdir(path.join(base, id.slice(0, 2)))).toEqual([id.slice(2, 4)])
})

test('rejects occupied targets and overlapping or symlinked paths, including the pre-initialization window', async () => {
  db.close()
  const lock = await acquireStorageLock(config.storage_path, config, 'test')
  try { await expect(createBackup(config, output)).rejects.toThrow(/占用/) }
  finally { lock.release() }
  await fs.symlink(config.blob_storage_path, path.join(temp, 'alias'))
  await expect(createBackup(config, path.join(temp, 'alias/copy'))).rejects.toThrow(/重叠/)
  await fs.symlink(path.join(temp, 'alias'), path.join(config.blob_storage_path, 'bad'))
  await expect(createBackup(config, output)).rejects.toThrow(/符号链接/)
  await fs.unlink(path.join(config.blob_storage_path, 'bad'))
  expect((await fs.readdir(temp)).some(name => name.includes('.partial-'))).toBe(false)
  await createBackup(config, output)
  const targetLock = await acquireStorageLock(target, {
    blob_storage_locations: {}, blob_storage_path: path.join(target, 'blobs'),
  }, 'test')
  try { await expect(restoreBackup(output, target)).rejects.toThrow(/占用/) }
  finally { targetLock.release() }
  await expect(fs.stat(target)).rejects.toMatchObject({ code: 'ENOENT' })
})

test('refuses missing source bytes, altered backup bytes and manifest tampering before publication', async () => {
  const { file } = await loose('source')
  db.close()
  await fs.writeFile(file, 'corruption')
  await expect(createBackup(config, output)).rejects.toThrow(/SHA-256/)
  await fs.unlink(file)
  await expect(createBackup(config, output)).rejects.toThrow(/Blob 缺失/)
  await fs.writeFile(file, 'content-source')
  await createBackup(config, output)
  const copied = path.join(output, 'storage', path.relative(config.storage_path, file))
  await fs.writeFile(copied, 'content-tamper')
  await expect(restoreBackup(output, target)).rejects.toThrow(/SHA-256/)
  await expect(fs.stat(target)).rejects.toMatchObject({ code: 'ENOENT' })
  await fs.appendFile(path.join(output, 'manifest.json'), ' ')
  await expect(verifyBackup(output)).rejects.toThrow(/清单 SHA-256/)
})
