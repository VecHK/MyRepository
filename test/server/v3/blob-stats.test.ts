import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, test } from 'vitest'

import {
  initialize_v3_database,
  open_v3_database,
  with_v3_transaction,
} from '../../../src/server/db'
import { BLOB_STATS_SQL } from '../../../src/server/gc/stats'
import { PACK_SCHEMA_SQL } from '../../../src/server/pack/schema'
import { open_v3_repository, type V3Repository } from '../../../src/server/repo/repository'
import { V8_SCHEMA_SQL, V3_SCHEMA_VERSION } from '../../../src/server/schema'
import { test_blob_storage } from './blob-storage-fixture'
import { create_test_image_service } from './image-service-fixture'

describe('blob summary statistics', () => {
  let tmp: string
  let repo: V3Repository

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-v3-blob-stats-'))
    repo = await open_v3_repository(
      path.join(tmp, 'storage'),
      test_blob_storage(path.join(tmp, 'storage')),
      create_test_image_service(),
    )
    await fs.mkdir(repo.blob_store.write_root('source'), { recursive: true })
  })

  afterEach(async () => {
    await repo.gc.stop()
    repo.close()
    await fs.rm(tmp, { recursive: true, force: true })
  })

  const upload = (text: string, purpose = 'source') => repo.upload_blob({
    bytes: Buffer.from(text),
    filename: 'a.txt',
    purpose,
  })

  test('registered blob count and bytes follow inserts, duplicates, updates and deletes', async () => {
    const first = await upload('hello')
    expect(repo.gc.status()).toMatchObject({
      registered: 1,
      registered_bytes: 5,
      files: 0,
      bytes: 0,
      unused: 0,
      unused_bytes: 0,
      issues: 0,
    })

    await upload('hello')
    expect(repo.gc.status()).toMatchObject({ registered: 1, registered_bytes: 5 })

    const second = await upload('world!')
    expect(repo.gc.status()).toMatchObject({ registered: 2, registered_bytes: 11 })

    repo.db.prepare('UPDATE blobs SET size = size + 1 WHERE id = ?').run(second.id)
    expect(repo.gc.status()).toMatchObject({ registered: 2, registered_bytes: 12 })

    with_v3_transaction(repo.db, () => {
      repo.db.prepare('DELETE FROM blobs WHERE id = ?').run(first.id)
    })
    expect(repo.gc.status()).toMatchObject({ registered: 1, registered_bytes: 7 })
  })

  test('duplicate uploads reuse one physical copy, while legacy multiple copies still count as physical files', async () => {
    const blob = await upload('same')
    await upload('same', 'derived')
    // A legacy per-purpose duplicate may already exist on disk.
    await repo.blob_store.write_bytes(
      Buffer.from('same'),
      { mime: 'text/plain', width: null, height: null },
      'derived',
    )
    await repo.gc.run('scan')

    expect(repo.gc.status()).toMatchObject({
      registered: 1,
      registered_bytes: 4,
      files: 2,
      bytes: 8,
      unused: 2,
      unused_bytes: 8,
      issues: 0,
    })
    expect(await repo.blob_exists(blob.id)).toBe(true)
  })

  test('scan, reference restoration, cleanup and startup refresh keep scan summaries current', async () => {
    const first = await upload('alpha')
    const second = await upload('beta')

    await repo.gc.run('scan')
    expect(repo.gc.status()).toMatchObject({
      registered: 2,
      registered_bytes: 9,
      files: 2,
      bytes: 9,
      unused: 2,
      unused_bytes: 9,
      issues: 0,
    })

    // The reference trigger clears the candidate; the summary trigger must
    // update both unused_count and unused_bytes immediately.
    await repo.add_item({ role: 'file', title: 'keep', blob_id: first.id })
    expect(repo.gc.status()).toMatchObject({
      registered: 2,
      registered_bytes: 9,
      files: 2,
      bytes: 9,
      unused: 1,
      unused_bytes: 4,
      issues: 0,
    })

    await repo.gc.run('clean', {
      scan: repo.gc.status().scan,
      filter: { tab: 'unused', order: 'largest' },
      all: true,
      keys: [],
      as_of: Date.now(),
    })
    expect(repo.gc.status()).toMatchObject({
      registered: 1,
      registered_bytes: 5,
      files: 1,
      bytes: 5,
      unused: 0,
      unused_bytes: 0,
      issues: 0,
    })
    expect(await repo.blob_exists(first.id)).toBe(true)
    expect(await repo.blob_exists(second.id)).toBe(false)

    // Simulate counters lost after an interrupted cleanup, then repair them on
    // the same startup path that recovers pending GC operations.
    repo.db.prepare('UPDATE blob_stats SET file_count = 999, file_bytes = 999 WHERE id = 1').run()
    await repo.gc.start()
    expect(repo.gc.status()).toMatchObject({ files: 1, bytes: 5 })
  })
})

test('v4 databases migrate to v5 and backfill both registered and scan summaries', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-v3-stats-migration-'))
  const db_path = path.join(dir, 'myrepository.db')
  const db = open_v3_database(db_path)
  try {
    db.exec(V8_SCHEMA_SQL.replace(BLOB_STATS_SQL, '').replace(PACK_SCHEMA_SQL, ''))
    db.exec('PRAGMA user_version = 4')
    const id1 = '1'.repeat(64)
    const id2 = '2'.repeat(64)
    db.prepare(`INSERT INTO blobs(id, size, mime, width, height, create_date)
      VALUES (?, ?, 'text/plain', NULL, NULL, 1)`).run(id1, 10)
    db.prepare(`INSERT INTO blobs(id, size, mime, width, height, create_date)
      VALUES (?, ?, 'text/plain', NULL, NULL, 1)`).run(id2, 20)
    db.prepare(`INSERT INTO blob_gc_files(root, purpose, blob_id, signature, size, issue, candidate)
      VALUES ('/x', 'source', ?, 'sig-1', 10, NULL, NULL)`).run(id1)
    db.prepare(`INSERT INTO blob_gc_files(root, purpose, blob_id, signature, size, issue, candidate)
      VALUES ('/x', 'source', ?, 'sig-2', 20, NULL, 'candidate-2')`).run(id2)

    initialize_v3_database(db)
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(V3_SCHEMA_VERSION)
    expect(db.prepare('SELECT * FROM blob_stats WHERE id = 1').get()).toEqual({
      id: 1,
      registered_count: 2,
      registered_bytes: 30,
      file_count: 2,
      file_bytes: 30,
      unused_count: 1,
      unused_bytes: 20,
      issue_count: 0,
    })

    db.prepare(`INSERT INTO blobs(id, size, mime, width, height, create_date)
      VALUES (?, 5, 'text/plain', NULL, NULL, 1)`).run('3'.repeat(64))
    expect(db.prepare('SELECT registered_count, registered_bytes FROM blob_stats WHERE id = 1').get())
      .toEqual({ registered_count: 3, registered_bytes: 35 })
  } finally {
    db.close()
    await fs.rm(dir, { recursive: true, force: true })
  }
})
