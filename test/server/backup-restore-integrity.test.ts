import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'

import { timeout } from 'vait'

import { backupItemsAndTags } from '../../src/server/legacy/commands/backup-items-tags'
import { restoreItemsAndTags } from '../../src/server/legacy/commands/restore-items-tags'
import { constructFileID } from '../../src/server/legacy/core/File'
import { addItem, updateItem } from '../../src/server/legacy/core/ItemPool'
import type { Item } from '../../src/server/legacy/core/Item'
import type { Tag } from '../../src/server/legacy/core/Tag'
import { newTag } from '../../src/server/legacy/core/TagPool'
import { initRepositoryInstance, type RepositoryInstance } from '../../src/server/legacy/init/repository'
import { PoolStorage } from '../../src/server/legacy/repo/storage/init/v2'
import { createForm } from './common'

const temp_roots: string[] = []

async function makeRoot(prefix: string) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  temp_roots.push(root)
  return root
}

async function waitForStorageToMatch(
  repo: RepositoryInstance,
  storage_path: string,
) {
  const expected_items = [...repo.itempool_op[0]().map.values()]
  const expected_tags = [...repo.tagpool_op[0]().map.values()]
  const pool_storage = PoolStorage(storage_path)
  const deadline = Date.now() + 5000
  let last_error: unknown

  while (Date.now() < deadline) {
    try {
      const [items, tags] = await Promise.all([
        pool_storage.item.readAll(),
        pool_storage.tag.readAll(),
      ])
      const items_match = (
        items.length === expected_items.length &&
        expected_items.every(expected => {
          const actual = items.find(item => item.id === expected.id)
          return actual !== undefined && isDeepStrictEqual(actual, expected)
        })
      )
      const tags_match = (
        tags.length === expected_tags.length &&
        expected_tags.every(expected => {
          const actual = tags.find(tag => tag.id === expected.id)
          return actual !== undefined && isDeepStrictEqual(actual, expected)
        })
      )
      if (items_match && tags_match) {
        return
      }
    } catch (error) {
      last_error = error
    }
    await timeout(25)
  }

  const reason = last_error instanceof Error ? `: ${last_error.message}` : ''
  throw new Error(`等待 RepositoryInstance 落盘超时${reason}`)
}

afterEach(async () => {
  await Promise.all(
    temp_roots.splice(0).map(root => fs.rm(root, { recursive: true, force: true }))
  )
})

test('backup/restore preserves every item and tag field through RepositoryInstance', async () => {
  const root = await makeRoot('repository-integrity-')
  const original_config = {
    http_port: 11782,
    storage_path: path.join(root, 'original'),
    filepool_path: path.join(root, 'original-files'),
  }
  const original_repo = await initRepositoryInstance(original_config)

  const [, itemOp] = original_repo.itempool_op
  const [, tagOp] = original_repo.tagpool_op

  const author_tag = tagOp(newTag, {
    name: 'type/author',
    attributes: {
      priority: 1,
      labels: ['main', true],
    },
  })
  const manga_tag = tagOp(newTag, {
    name: 'type/manga',
    attributes: {
      color: 'black',
      enabled: true,
    },
  })

  const parent = itemOp(addItem, createForm({
    title: 'Original parent',
    tags: [author_tag.id, manga_tag.id],
    attributes: {
      rank: '💘💘💘',
      score: 42,
      enabled: true,
      list: ['a', 1, false],
    },
    cover: constructFileID(101, 'webp'),
    original: constructFileID(202, 'jpg'),
    cover_width: 800,
    cover_height: 1200,
    parent: null,
    release_date: '2020-01-02T03:04:05.000Z',
  }))

  const child = itemOp(addItem, createForm({
    title: 'Original child',
    tags: [manga_tag.id],
    attributes: {
      note: 'child',
      flags: [true, false],
    },
    cover: null,
    original: null,
    cover_width: 0,
    cover_height: 0,
    parent: parent.id,
    release_date: null,
  }))

  // original 数组会反过来把 parent/child 的 parent 指向这个 item。
  itemOp(addItem, createForm({
    title: 'Original collection',
    tags: [],
    attributes: {
      collection: true,
    },
    cover: constructFileID(303, 'png'),
    original: [parent.id, child.id],
    cover_width: 640,
    cover_height: 480,
    parent: null,
    release_date: '2022-03-04T05:06:07.000Z',
  }))

  itemOp(updateItem, parent.id, {
    title: 'Original parent updated',
    tags: [author_tag.id],
    attributes: {
      rank: '💘💘💘',
      score: 99,
      enabled: false,
      list: ['updated', 2],
    },
    cover: constructFileID(404, 'jpeg'),
  })

  await waitForStorageToMatch(original_repo, original_config.storage_path)

  const backup = await backupItemsAndTags({
    repo: original_repo,
    save_path: path.join(root, 'backups'),
    now: new Date(2026, 0, 2, 3, 4, 5),
  })

  const restored_config = {
    http_port: 11783,
    storage_path: path.join(root, 'restored'),
    filepool_path: path.join(root, 'restored-files'),
  }

  await restoreItemsAndTags({
    backup_path: backup.backup_path,
    restore_path: restored_config.storage_path,
  })

  const restored_repo = await initRepositoryInstance(restored_config)

  const original_items = [...original_repo.itempool_op[0]().map.values()]
  const restored_items = [...restored_repo.itempool_op[0]().map.values()]
  const original_item_map = new Map(original_items.map(item => [item.id, item]))
  const restored_item_map = new Map(restored_items.map(item => [item.id, item]))

  expect(restored_items).toHaveLength(original_items.length)
  expect([...restored_item_map.keys()].sort()).toEqual([...original_item_map.keys()].sort())

  for (const original_item of original_items) {
    const restored_item = restored_item_map.get(original_item.id)
    expect(restored_item, `item ${original_item.id} missing`).toBeDefined()

    for (const field of Object.keys(original_item) as Array<keyof Item>) {
      expect(
        restored_item![field],
        `item ${original_item.id} field ${String(field)} differs`,
      ).toStrictEqual(original_item[field])
    }
  }

  const original_tags = [...original_repo.tagpool_op[0]().map.values()]
  const restored_tags = [...restored_repo.tagpool_op[0]().map.values()]
  const restored_tag_map = new Map(restored_tags.map(tag => [tag.id, tag]))

  expect(restored_tags).toHaveLength(original_tags.length)
  for (const original_tag of original_tags) {
    const restored_tag = restored_tag_map.get(original_tag.id)
    expect(restored_tag, `tag ${original_tag.id} missing`).toBeDefined()

    for (const field of Object.keys(original_tag) as Array<keyof Tag>) {
      expect(
        restored_tag![field],
        `tag ${original_tag.id} field ${String(field)} differs`,
      ).toStrictEqual(original_tag[field])
    }
  }

  const backup_files = (await fs.readdir(backup.backup_path)).sort()
  expect(backup_files).toEqual(['items.json', 'tags.json', 'version.json'])
  const restored_root_files = (await fs.readdir(restored_config.storage_path)).sort()
  expect(restored_root_files).toEqual(['item-pool', 'tag-pool', 'version.json'])
})
