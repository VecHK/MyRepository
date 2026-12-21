import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import request from 'supertest'
import { expect, test } from 'vitest'

import { createApi } from '../../src/server/legacy/api'
import { initConfig } from '../../src/server/legacy/init/config'
import { initRepositoryInstance } from '../../src/server/legacy/init/repository'
import { createForm } from './common'

async function waitFor(check: () => Promise<boolean>, message: string) {
  const started_at = Date.now()
  while (Date.now() - started_at < 2000) {
    if (await check()) {
      return
    }
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw new Error(`等待超时：${message}`)
}

async function exists(file_path: string) {
  try {
    await fs.access(file_path)
    return true
  } catch {
    return false
  }
}

function pool_file_path(storage_path: string, pool: 'tag' | 'item', id: number) {
  const split = Math.floor(id / 4000) * 4000
  return path.join(storage_path, `${pool}-pool`, `${split}`, `${id}.json`)
}

function action(app: ReturnType<typeof createApi>, action_name: string, payload: unknown) {
  return request(app.callback())
    .post('/action')
    .send({ action: action_name, payload })
    .then(response => {
      expect(response.status, `${action_name}: ${response.text}`).toBe(200)
      return JSON.parse(response.text)
    })
}

test('deleteTag persists the tag removal and clears item references after restart', async () => {
  const temp_dir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-delete-tag-'))
  const config = initConfig({
    http_port: 0,
    storage_path: path.join(temp_dir, 'storage'),
    filepool_path: path.join(temp_dir, 'files'),
  })

  try {
    const repo = await initRepositoryInstance(config)
    const app = createApi(repo)

    const tag = await action(app, 'newTag', { name: 'delete-persisted-tag', attributes: {} })
    const item = await action(app, 'addItem', createForm({
      title: 'delete-persisted-item',
      tags: [tag.id],
    }))
    const tag_path = pool_file_path(config.storage_path, 'tag', tag.id)
    const item_path = pool_file_path(config.storage_path, 'item', item.id)

    await waitFor(
      async () => await exists(tag_path) && await exists(item_path),
      '初始 tag 与 item 文件写入'
    )

    await action(app, 'deleteTag', { tag_id: tag.id })
    expect(repo.tagpool_op[0]().map.has(tag.id)).toBe(false)
    expect(
      Array.from(repo.itempool_op[0]().map.values()).find(item_in_pool => item_in_pool.id === item.id)?.tags
    ).not.toContain(tag.id)

    await waitFor(async () => !await exists(tag_path), 'tag 文件删除')
    await waitFor(async () => {
      const raw_item = JSON.parse(await fs.readFile(item_path, 'utf8'))
      return !raw_item.tags.includes(tag.id)
    }, 'item 文件中的 tag 引用删除')

    const restarted = await initRepositoryInstance(config)
    expect(restarted.tagpool_op[0]().map.has(tag.id)).toBe(false)
    expect(
      Array.from(restarted.itempool_op[0]().map.values()).find(item_in_pool => item_in_pool.id === item.id)?.tags
    ).not.toContain(tag.id)
  } finally {
    await fs.rm(temp_dir, { recursive: true, force: true })
  }
})

test('deleteItemRecursive still persists removal of the parent and its children', async () => {
  const temp_dir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-delete-item-'))
  const config = initConfig({
    http_port: 0,
    storage_path: path.join(temp_dir, 'storage'),
    filepool_path: path.join(temp_dir, 'files'),
  })

  try {
    const repo = await initRepositoryInstance(config)
    const app = createApi(repo)

    const child = await action(app, 'addItem', createForm({ title: 'delete-child' }))
    const parent = await action(app, 'addItem', createForm({
      title: 'delete-parent',
      original: [child.id],
    }))
    const child_path = pool_file_path(config.storage_path, 'item', child.id)
    const parent_path = pool_file_path(config.storage_path, 'item', parent.id)

    await waitFor(
      async () => await exists(child_path) && await exists(parent_path),
      '初始 parent 与 child 文件写入'
    )

    const result = await action(app, 'deleteItemRecursive', parent.id)
    expect(new Set(result.deleted_ids)).toEqual(new Set([parent.id, child.id]))
    expect(repo.itempool_op[0]().map.has(parent.id)).toBe(false)
    expect(repo.itempool_op[0]().map.has(child.id)).toBe(false)

    await waitFor(
      async () => !await exists(child_path) && !await exists(parent_path),
      'parent 与 child 文件删除'
    )

    const restarted = await initRepositoryInstance(config)
    expect(restarted.itempool_op[0]().map.has(parent.id)).toBe(false)
    expect(restarted.itempool_op[0]().map.has(child.id)).toBe(false)
  } finally {
    await fs.rm(temp_dir, { recursive: true, force: true })
  }
})
