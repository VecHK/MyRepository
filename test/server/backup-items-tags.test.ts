import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import {
  backupItemsAndTags,
  formatBackupDirName,
} from '../../src/server/commands/backup-items-tags'
import { initPlainRawItem } from './common'
import { parseRawItem, type Item_raw } from '../../src/server/core/Item'
import { tagID, type Tag } from '../../src/server/core/Tag'
import { StorageInst } from '../../src/server/repo/storage/init'
import { PoolStorage } from '../../src/server/repo/storage/init/v2'
import { readJSON } from '../../src/server/utils/json'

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
  await pool_storage.item.driver.create(parseRawItem({
    ...initPlainRawItem(1),
    title: 'First item',
    tags: [tagID(7)],
  }))
}

afterEach(async () => {
  await Promise.all(
    temp_roots.splice(0).map(root => fs.rm(root, { recursive: true, force: true }))
  )
})

test('formats a backup directory name', () => {
  expect(formatBackupDirName(new Date(2026, 0, 2, 3, 4, 5))).toBe(
    'repository_bak-20260102-030405'
  )
})

test('creates a complete items/tags/version snapshot', async () => {
  const root = await makeRoot('repository-backup-')
  const storage_path = path.join(root, 'storage')
  await createStorage(storage_path)

  const save_path = path.join(root, 'backups')
  const result = await backupItemsAndTags({
    storage_path,
    save_path,
    now: new Date(2026, 0, 2, 3, 4, 5),
  })

  expect(result.backup_path).toBe(
    path.join(save_path, 'repository_bak-20260102-030405')
  )
  expect(result.item_count).toBe(2)
  expect(result.tag_count).toBe(1)
  expect(result.version).toBe(2)

  const files = (await fs.readdir(result.backup_path)).sort()
  expect(files).toEqual(['items.json', 'tags.json', 'version.json'])

  const items = await readJSON<Item_raw[]>(
    path.join(result.backup_path, 'items.json')
  )
  expect(items.map(item => item.id)).toEqual([1, 3])
  expect(items.map(item => item.title)).toEqual(['First item', 'Third item'])
  expect(typeof items[1].create_date).toBe('string')
  expect(typeof items[1].update_date).toBe('string')
  expect(items[1].release_date).toBe('2024-01-02T03:04:05.000Z')

  const tags = await readJSON<Tag[]>(
    path.join(result.backup_path, 'tags.json')
  )
  expect(tags).toEqual([
    { id: 7, name: 'type/author', attributes: {} },
  ])

  expect(await readJSON(path.join(result.backup_path, 'version.json'))).toBe(2)
  await expect(pathExists(path.join(storage_path, 'files'))).resolves.toBe(false)
})

test('does not create a backup when the storage is missing', async () => {
  const root = await makeRoot('repository-backup-missing-')
  const save_path = path.join(root, 'backups')

  await expect(backupItemsAndTags({
    storage_path: path.join(root, 'missing-storage'),
    save_path,
  })).rejects.toThrow(/存储库路径不存在或不是目录/)

  await expect(pathExists(save_path)).resolves.toBe(false)
})

test('does not overwrite an existing backup directory', async () => {
  const root = await makeRoot('repository-backup-collision-')
  const storage_path = path.join(root, 'storage')
  await createStorage(storage_path)

  const save_path = path.join(root, 'backups')
  const now = new Date(2026, 0, 2, 3, 4, 5)
  const first = await backupItemsAndTags({ storage_path, save_path, now })

  await expect(
    backupItemsAndTags({ storage_path, save_path, now })
  ).rejects.toThrow(/备份目录已存在/)

  const files = await fs.readdir(first.backup_path)
  expect(files.sort()).toEqual(['items.json', 'tags.json', 'version.json'])
})

async function pathExists(file_path: string) {
  try {
    await fs.access(file_path)
    return true
  } catch {
    return false
  }
}
