import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, test } from 'vitest'

import { BlobStore } from '../../../src/server/blob-store'
import { open_v3_database } from '../../../src/server/db'
import { open_v3_repository } from '../../../src/server/repo/repository'
import {
  create_v3_storage,
  open_v3_storage,
  read_v3_version,
} from '../../../src/server/storage'
import { migrate_v3_blob_layout } from '../../../src/server/storage-migration'
import { test_blob_path, test_blob_storage } from './blob-storage-fixture'
import { create_test_image_service } from './image-service-fixture'

let tmpdir: string

beforeEach(async () => {
  tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-v3-blob-layout-'))
})

afterEach(async () => {
  await fs.rm(tmpdir, { recursive: true, force: true })
})

async function make_legacy_storage(storage_path: string, blobs: readonly { bytes: Buffer; mime: string }[]) {
  const db = create_v3_storage(storage_path)
  try {
    for (const blob of blobs) {
      const id = (await import('node:crypto')).createHash('sha256').update(blob.bytes).digest('hex')
      db.prepare(`
        INSERT INTO blobs(id, size, mime, width, height, create_date)
        VALUES (?, ?, ?, NULL, NULL, ?)
      `).run(id, blob.bytes.length, blob.mime, 123)
      const old_path = path.join(storage_path, 'blobs', id.slice(0, 2), id.slice(2, 4), id)
      await fs.mkdir(path.dirname(old_path), { recursive: true })
      await fs.writeFile(old_path, blob.bytes)
    }
  } finally {
    db.close()
  }
  await fs.writeFile(path.join(storage_path, 'version.json'), '3')
}

describe('storage v3 -> v4 blob layout migration', () => {
  test('copies and verifies old blob shards into source, bumps version, and removes old files', async () => {
    const storage_path = path.join(tmpdir, 'storage')
    const blob_storage = test_blob_storage(storage_path)
    await make_legacy_storage(storage_path, [
      { bytes: Buffer.from('first old blob'), mime: 'text/plain' },
      { bytes: Buffer.from('second old blob'), mime: 'application/octet-stream' },
    ])
    const db = open_v3_database(path.join(storage_path, 'myrepository.db'))
    const ids = (db.prepare('SELECT id FROM blobs ORDER BY id').all() as Array<{ id: string }>).map(row => row.id)
    db.close()

    const report = await migrate_v3_blob_layout({ storage_path, blob_storage })
    expect(report.blob_count).toBe(2)
    expect(report.copied_count).toBe(2)
    expect(report.old_file_removed_count).toBe(2)
    expect(await read_v3_version(storage_path)).toBe(4)

    const store = new BlobStore(blob_storage)
    for (const id of ids) {
      expect(await store.resolve_path(id)).toBe(test_blob_path(storage_path, id))
      await expect(fs.stat(test_blob_path(storage_path, id))).resolves.toBeDefined()
      // Old hash-shard files are removed after the verified copy.
      await expect(fs.stat(path.join(storage_path, 'blobs', id.slice(0, 2), id.slice(2, 4), id))).rejects.toThrow()
    }

    // New code can open the migrated storage and still resolve the blobs.
    const repo = await open_v3_repository(storage_path, blob_storage, create_test_image_service())
    try {
      expect(await repo.resolve_blob_path(ids[0]!)).toBe(test_blob_path(storage_path, ids[0]!))
      expect(repo.get_blob_meta(ids[0]!)).not.toBeNull()
    } finally {
      repo.close()
    }

    await expect(migrate_v3_blob_layout({ storage_path, blob_storage }))
      .rejects.toThrow(/只能迁移 storage v3/)
  })

  test('leaves the old storage at v3 when a blob file is missing', async () => {
    const storage_path = path.join(tmpdir, 'missing-storage')
    await make_legacy_storage(storage_path, [
      { bytes: Buffer.from('will be removed'), mime: 'text/plain' },
    ])
    const db = open_v3_database(path.join(storage_path, 'myrepository.db'))
    const id = (db.prepare('SELECT id FROM blobs').get() as { id: string }).id
    db.close()
    await fs.rm(path.join(storage_path, 'blobs', id.slice(0, 2), id.slice(2, 4), id))

    await expect(migrate_v3_blob_layout({
      storage_path,
      blob_storage: test_blob_storage(storage_path),
    })).rejects.toThrow(/blob 文件缺失/)
    expect(await read_v3_version(storage_path)).toBe(3)
    expect(() => open_v3_storage(storage_path)).toThrow(/v3:migrate-blob-layout/) 
  })

  test('a fresh v4 storage no longer gets a fixed storage/blobs directory', async () => {
    const storage_path = path.join(tmpdir, 'fresh')
    const db = create_v3_storage(storage_path)
    db.close()
    expect(await read_v3_version(storage_path)).toBe(4)
    await expect(fs.stat(path.join(storage_path, 'blobs'))).rejects.toThrow()
  })

  test('refuses blob layout migration when the database file is missing', async () => {
    const storage_path = path.join(tmpdir, 'migration-missing-db')
    await fs.mkdir(storage_path, { recursive: true })
    await fs.writeFile(path.join(storage_path, 'version.json'), '3')
    await expect(migrate_v3_blob_layout({
      storage_path,
      blob_storage: test_blob_storage(storage_path),
    })).rejects.toThrow(/缺少数据库文件/)
    expect(await read_v3_version(storage_path)).toBe(3)
    await expect(fs.stat(path.join(storage_path, 'myrepository.db'))).rejects.toThrow()
  })
})
