import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { with_v3_transaction } from '../../../src/server/db'
import { open_v3_repository, type V3Repository } from '../../../src/server/repo/repository'
import { test_blob_storage } from './blob-storage-fixture'
import { create_test_image_service } from './image-service-fixture'

vi.mock('../../../src/shared/blob-pack', async original => ({
  ...await original<typeof import('../../../src/shared/blob-pack')>(),
  PACK_FILE_BYTES: 64 * 1024,
}))

let dir: string
let repo: V3Repository
let packID: string
let file: string
function open() {
  const storage = path.join(dir, 'storage')
  return open_v3_repository(storage, test_blob_storage(storage), create_test_image_service(), { purposes: ['source'] })
}
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mr-reclaim-'))
  repo = await open()
  const meta = await repo.upload_blob({ bytes: Buffer.from('old content'), filename: 'a' })
  const entry = repo.blobs.pack.entries_for_blob(meta.id)[0]!
  packID = entry.pack_id
  file = repo.blobs.pack.pack_path(packID)
  await repo.blobs.pack.with_lock(packID, () => with_v3_transaction(repo.db, () => {
    repo.blobs.pack.remove_entry_in_transaction(entry.id)
    repo.db.prepare('DELETE FROM blobs WHERE id=?').run(meta.id)
  }))
})

afterEach(async () => {
  await repo.gc.stop()
  repo.close()
  await fs.rm(dir, { force: true, recursive: true })
})

test.each(['journal', 'rename', 'commit', 'unlink'])('reopen recovers empty Pack after %s', async step => {
  const committed = step === 'commit' || step === 'unlink'
  repo.db.prepare("INSERT INTO blob_pack_deletions VALUES(?,'source',0)").run(packID)
  if (step !== 'journal') await fs.rename(file, file + '.deleting')
  if (committed) with_v3_transaction(repo.db, () => {
    repo.db.exec(`DELETE FROM blob_pack_available_segments; DELETE FROM blob_packs;
      UPDATE blob_pack_deletions SET committed=1`)
  })
  if (step === 'unlink') await fs.unlink(file + '.deleting')
  repo.close()
  repo = await open()
  expect(repo.db.prepare('SELECT * FROM blob_pack_deletions').all()).toEqual([])
  await expect(fs.stat(file + '.deleting')).rejects.toMatchObject({ code: 'ENOENT' })
  if (committed) await expect(fs.stat(file)).rejects.toMatchObject({ code: 'ENOENT' })
  else {
    expect((await fs.stat(file)).size).toBe(64 * 1024)
    await repo.blobs.pack.assert_registered_pack_healthy(packID, { operation: 'read', require_layout: true })
  }
  await repo.gc.run('scan')
  expect(repo.gc.status().files).toBe(0)
  expect(repo.db.prepare('SELECT * FROM blob_packs').all()).toEqual([])
  expect(repo.check_integrity()).toEqual({ integrity: ['ok'], foreign_key_violations: [] })
})
