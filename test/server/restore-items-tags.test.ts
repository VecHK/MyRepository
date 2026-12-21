import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { vi } from 'vitest'

import { backupItemsAndTags } from '../../src/server/legacy/commands/backup-items-tags'
import {
  RESTORE_WRITE_CONCURRENCY,
  restoreItemsAndTags,
} from '../../src/server/legacy/commands/restore-items-tags'
import { initPlainRawItem } from './common'
import { itemID, parseRawItem } from '../../src/server/legacy/core/Item'
import { tagID } from '../../src/server/legacy/core/Tag'
import { StorageInst } from '../../src/server/legacy/repo/storage/init'
import { PoolStorage } from '../../src/server/legacy/repo/storage/init/v2'
import { initRepositoryInstance } from '../../src/server/legacy/init/repository'

const temp_roots: string[] = []

async function makeRoot(prefix: string) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  temp_roots.push(root)
  return root
}

async function createStorage(storage_path: string) {
  await StorageInst(storage_path)
  const pool_storage = PoolStorage(storage_path)

  await pool_storage.tag.driver.create({
    id: tagID(7),
    name: 'type/author',
    attributes: {},
  })

  await pool_storage.item.driver.create(parseRawItem({
    ...initPlainRawItem(3),
    title: 'Third item',
    release_date: '2024-01-02T03:04:05.000Z',
    tags: [tagID(7)],
  }))
}

async function createBackup(root: string) {
  const storage_path = path.join(root, 'storage')
  await createStorage(storage_path)
  const repo = await initRepositoryInstance({
    http_port: 11782,
    storage_path,
    filepool_path: path.join(root, 'files'),
  })
  return backupItemsAndTags({
    repo,
    save_path: path.join(root, 'backups'),
    now: new Date(2026, 0, 2, 3, 4, 5),
  })
}

afterEach(async () => {
  await Promise.all(
    temp_roots.splice(0).map(root => fs.rm(root, { recursive: true, force: true }))
  )
})

test('expands a backup into a new v2 storage', async () => {
  const root = await makeRoot('repository-restore-')
  const backup = await createBackup(root)
  const restore_path = path.join(root, 'restored')

  const progress: string[] = []
  const result = await restoreItemsAndTags({
    backup_path: backup.backup_path,
    restore_path,
    on_progress: message => progress.push(message),
  })

  expect(progress).toEqual([
    '📥 读取备份文件...',
    '✍️ 开始写入恢复数据...',
    '展开 tags (1/1)',
    '展开 items (1/1)',
  ])
  expect(result.restore_path).toBe(restore_path)
  expect(result.item_count).toBe(1)
  expect(result.tag_count).toBe(1)
  expect(result.version).toBe(2)

  const files = (await fs.readdir(restore_path)).sort()
  expect(files).toEqual(['item-pool', 'tag-pool', 'version.json'])
  await expect(pathExists(path.join(restore_path, 'items.json'))).resolves.toBe(false)
  await expect(pathExists(path.join(restore_path, 'tags.json'))).resolves.toBe(false)
  await expect(pathExists(path.join(restore_path, 'files'))).resolves.toBe(false)

  const pool_storage = PoolStorage(restore_path)
  const items = await pool_storage.item.readAll()
  const tags = await pool_storage.tag.readAll()
  expect(items).toHaveLength(1)
  expect(items[0].id).toBe(itemID(3))
  expect(items[0].title).toBe('Third item')
  expect(items[0].create_date).toBeInstanceOf(Date)
  expect(items[0].tags).toEqual([tagID(7)])
  expect(tags).toEqual([{
    id: tagID(7),
    name: 'type/author',
    attributes: {},
  }])
})

test('streams 1200 items through the 1000-slot write Conveyor', async () => {
  const root = await makeRoot('repository-restore-stream-')
  const backup_path = path.join(root, 'backup')
  const restore_path = path.join(root, 'restored')
  await fs.mkdir(backup_path)

  const raw_items = Array.from({ length: 1200 }, (_, index) => (
    initPlainRawItem(index + 1)
  ))
  await fs.writeFile(path.join(backup_path, 'items.json'), JSON.stringify(raw_items))
  await fs.writeFile(path.join(backup_path, 'tags.json'), '[]')
  await fs.writeFile(path.join(backup_path, 'version.json'), '2')

  const progress: string[] = []
  const original_write_file = fs.writeFile.bind(fs)
  let in_flight = 0
  let max_in_flight = 0
  const write_file_spy = vi.spyOn(fs, 'writeFile').mockImplementation(async (...args) => {
    in_flight += 1
    max_in_flight = Math.max(max_in_flight, in_flight)
    try {
      return await original_write_file(...args)
    } finally {
      in_flight -= 1
    }
  })
  let result
  try {
    result = await restoreItemsAndTags({
      backup_path,
      restore_path,
      on_progress: message => progress.push(message),
    })
  } finally {
    write_file_spy.mockRestore()
  }

  expect(max_in_flight).toBeGreaterThan(1)
  expect(max_in_flight).toBeLessThanOrEqual(RESTORE_WRITE_CONCURRENCY)
  expect(result.item_count).toBe(1200)
  expect(progress).toEqual([
    '📥 读取备份文件...',
    '✍️ 开始写入恢复数据...',
    ...Array.from({ length: 12 }, (_, index) => `展开 items (${(index + 1) * 100})`),
    '展开 items (1200/1200)',
  ])

  const items = await PoolStorage(restore_path).item.readAll()
  expect(items).toHaveLength(1200)
  expect(items.map(item => item.id).sort((a, b) => a - b)).toEqual(
    Array.from({ length: 1200 }, (_, index) => itemID(index + 1))
  )
})

test('restores into an existing empty directory', async () => {
  const root = await makeRoot('repository-restore-empty-')
  const backup = await createBackup(root)
  const restore_path = path.join(root, 'restored')
  await fs.mkdir(restore_path)

  await expect(restoreItemsAndTags({
    backup_path: backup.backup_path,
    restore_path,
  })).resolves.toMatchObject({ restore_path, item_count: 1, version: 2 })
})

test('refuses a non-empty restore path without changing it', async () => {
  const root = await makeRoot('repository-restore-nonempty-')
  const backup = await createBackup(root)
  const restore_path = path.join(root, 'restored')
  await fs.mkdir(restore_path)
  const sentinel = path.join(restore_path, 'sentinel.txt')
  await fs.writeFile(sentinel, 'keep me')

  await expect(restoreItemsAndTags({
    backup_path: backup.backup_path,
    restore_path,
  })).rejects.toThrow(/必须为空目录/)

  expect(await fs.readFile(sentinel, 'utf8')).toBe('keep me')
})

test('rejects a malformed backup without creating the target', async () => {
  const root = await makeRoot('repository-restore-malformed-')
  const backup_path = path.join(root, 'backup')
  await fs.mkdir(backup_path)
  await fs.writeFile(path.join(backup_path, 'items.json'), '{}')
  await fs.writeFile(path.join(backup_path, 'tags.json'), '[]')
  await fs.writeFile(path.join(backup_path, 'version.json'), '2')

  const restore_path = path.join(root, 'restored')
  await expect(restoreItemsAndTags({
    backup_path,
    restore_path,
  })).rejects.toThrow(/items.json 必须是数组/)
  await expect(pathExists(restore_path)).resolves.toBe(false)
})

test('rejects an unsupported backup version without creating the target', async () => {
  const root = await makeRoot('repository-restore-version-')
  const backup = await createBackup(root)
  await fs.writeFile(
    path.join(backup.backup_path, 'version.json'),
    '1'
  )
  const restore_path = path.join(root, 'restored')

  await expect(restoreItemsAndTags({
    backup_path: backup.backup_path,
    restore_path,
  })).rejects.toThrow(/不受支持/)
  await expect(pathExists(restore_path)).resolves.toBe(false)
})

test('does not use STORAGE_PATH as the restore target', async () => {
  const root = await makeRoot('repository-restore-env-')
  const backup = await createBackup(root)
  const restore_path = path.join(root, 'restored')
  const env_storage = path.join(root, 'env-storage')
  const previous = process.env.STORAGE_PATH
  process.env.STORAGE_PATH = env_storage

  try {
    await restoreItemsAndTags({
      backup_path: backup.backup_path,
      restore_path,
    })
  } finally {
    if (previous === undefined) {
      delete process.env.STORAGE_PATH
    } else {
      process.env.STORAGE_PATH = previous
    }
  }

  await expect(pathExists(env_storage)).resolves.toBe(false)
  await expect(pathExists(restore_path)).resolves.toBe(true)
})

async function pathExists(file_path: string) {
  try {
    await fs.access(file_path)
    return true
  } catch {
    return false
  }
}
