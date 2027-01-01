import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { acquireStorageLock } from '../../../src/server/storage-lock'
import { open_v3_repository } from '../../../src/server/repo/repository'
import { import_repo_archives } from '../../../src/server/archive/import-repo'
import { create_test_image_service } from './image-service-fixture'
import { test_blob_storage } from './blob-storage-fixture'

let root: string
beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'mr-lock-')) })
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }) })

test('path guard survives staging renames and excludes import before it touches the database', async () => {
  const storage = path.join(root, 'storage')
  const config = test_blob_storage(storage)
  const repo = await open_v3_repository(storage, config, create_test_image_service())
  try {
    await repo.upload_blob({ purpose: 'dynamic', filename: 'a', bytes: Buffer.from('test') })
    const marker = path.join(config.blob_storage_path, 'dynamic', 'LOCK')
    expect(JSON.parse(await fs.readFile(marker, 'utf8'))).toMatchObject({ pid: process.pid, purpose: 'dynamic' })
    await fs.rename(storage, path.join(root, 'old'))
    await expect(import_repo_archives({ archive_paths: [], storage_path: storage, blob_storage: config }))
      .rejects.toThrow(/占用/)
  } finally { repo.close() }
  const lock = await acquireStorageLock(storage, config, 'import')
  lock.release()
})

test('external purpose contention rolls back acquired locks; process death releases the kernel lock', async () => {
  const storage = path.join(root, 'storage')
  const external = path.join(root, 'thumbnail')
  await fs.mkdir(external)
  const config = { ...test_blob_storage(storage), blob_storage_locations: { thumbnail: external } }
  const child = spawn(process.execPath, ['-e', `
    const fd = require('node:fs').openSync(process.argv[1], 'w+')
    if (!require('fs-native-extensions').tryLock(fd)) process.exit(1)
    process.send('ready')
    process.on('message', () => {})
  `, path.join(external, 'LOCK')], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] })
  try {
    await once(child, 'message')
    await expect(open_v3_repository(storage, config, create_test_image_service())).rejects.toThrow(/占用/)
    await expect(fs.stat(storage)).rejects.toMatchObject({ code: 'ENOENT' })
    const separate = await acquireStorageLock(storage, test_blob_storage(storage), 'check')
    separate.release()
  } finally {
    const exited = once(child, 'exit')
    child.kill('SIGKILL')
    await exited
  }
  const repo = await open_v3_repository(storage, config, create_test_image_service())
  try {
    await expect(acquireStorageLock(path.join(root, 'other'), config, 'backup')).rejects.toThrow(/占用/)
  } finally { repo.close() }
})
