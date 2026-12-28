import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import request from 'supertest'
import { expect, test } from 'vitest'

import { createApi } from '../../src/server/api'
import type { FileID } from '../../src/server/core/File'
import { initConfig } from '../../src/server/init/config'
import { initRepositoryInstance } from '../../src/server/init/repository'
import { delete_items_recursive_with_file_cleanup } from '../../src/server/repo/batch-delete-cleanup'
import { createForm } from './common'

function post_action(app: ReturnType<typeof createApi>, action_name: string, payload: unknown) {
  return request(app.callback())
    .post('/action')
    .send({ action: action_name, payload })
}

async function action<T = any>(
  app: ReturnType<typeof createApi>,
  action_name: string,
  payload: unknown,
): Promise<T> {
  const response = await post_action(app, action_name, payload)
  expect(response.status, `${action_name}: ${response.text}`).toBe(200)
  return JSON.parse(response.text) as T
}

async function exists(file_path: string): Promise<boolean> {
  try {
    await fs.access(file_path)
    return true
  } catch {
    return false
  }
}

async function wait_for(check: () => Promise<boolean>, message: string) {
  const started_at = Date.now()
  while (Date.now() - started_at < 2000) {
    if (await check()) return
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw new Error(`等待超时：${message}`)
}

function pool_file_path(storage_path: string, pool: 'tag' | 'item', id: number) {
  const split = Math.floor(id / 4000) * 4000
  return path.join(storage_path, `${pool}-pool`, `${split}`, `${id}.json`)
}

async function create_file(
  repo: Awaited<ReturnType<typeof initRepositoryInstance>>,
  extension: string = 'jpg',
): Promise<FileID> {
  const file_id = `${await repo.file_pool.requestFileNumber()}.${extension}` as FileID
  await repo.file_pool.saveFile(file_id, Buffer.from(`content:${file_id}`))
  return file_id
}

function texture_v2(files: {
  source: FileID
  left: FileID
  spine: FileID
  right: FileID
  left_thumb: FileID
  right_thumb: FileID
}) {
  return {
    version: 2,
    mode: 'complete',
    sources: [{
      file_id: files.source,
      width: 1000,
      height: 1500,
      crop: { x: 0, y: 0, width: 1, height: 1 },
    }],
    crop: { center_x: 0.5, spine_width: 0.08, face_width: 0.42 },
    assets: {
      faces: {
        left: { file_id: files.left, width: 500, height: 1440 },
        spine: { file_id: files.spine, width: 80, height: 1440 },
        right: { file_id: files.right, width: 500, height: 1440 },
      },
      thumbs: {
        left: { file_id: files.left_thumb, width: 480, height: 768 },
        right: { file_id: files.right_thumb, width: 480, height: 768 },
      },
    },
  }
}

test('batch delete removes only files released by the deleted subtree and preserves shared references', async () => {
  const temp_dir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-batch-cleanup-'))
  const config = initConfig({
    http_port: 0,
    storage_path: path.join(temp_dir, 'storage'),
    filepool_path: path.join(temp_dir, 'files'),
  })
  try {
    const repo = await initRepositoryInstance(config)
    const app = createApi(repo)

    const shared_cover = await create_file(repo)
    const child_file = await create_file(repo)
    const parent_front = await create_file(repo)
    const parent_back = await create_file(repo)
    const survivor_file = await create_file(repo)
    const survivor_texture = {
      left: await create_file(repo, 'avif'),
      spine: await create_file(repo, 'avif'),
      right: await create_file(repo, 'avif'),
      left_thumb: await create_file(repo, 'avif'),
      right_thumb: await create_file(repo, 'avif'),
    }
    const orphan_file = await create_file(repo)
    const paths = new Map<FileID, string>()
    for (const file_id of [
      shared_cover,
      child_file,
      parent_front,
      parent_back,
      survivor_file,
      ...Object.values(survivor_texture),
      orphan_file,
    ]) {
      paths.set(file_id, repo.file_pool.getFilePath(file_id))
    }

    const child = await action(app, 'addItem', createForm({
      title: 'batch-child',
      original: child_file,
      cover: shared_cover,
    }))
    const parent = await action(app, 'addItem', createForm({
      title: 'batch-parent',
      original: [child.id],
      cover: shared_cover,
      attributes: {
        book_texture: {
          version: 1,
          mode: 'no-spine',
          front_file_id: parent_front,
          back_file_id: parent_back,
          image_width: 500,
          image_height: 700,
        },
      },
    }))
    const survivor = await action(app, 'addItem', createForm({
      title: 'batch-survivor',
      original: survivor_file,
      cover: parent_front,
      attributes: {
        book_texture: texture_v2({ source: child_file, ...survivor_texture }),
      },
    }))

    const first = await action(app, 'deleteItemsRecursiveWithFileCleanup', {
      root_ids: [parent.id],
    })
    expect(new Set(first.deleted_ids)).toEqual(new Set([parent.id, child.id]))
    expect(first.file_cleanup).toEqual({ removed: 2, missing: 0, failed: [] })
    expect(repo.file_cleanup_state.active).toBe(false)
    expect(await exists(paths.get(shared_cover)!)).toBe(false)
    expect(await exists(paths.get(parent_back)!)).toBe(false)
    expect(await exists(paths.get(child_file)!)).toBe(true)
    expect(await exists(paths.get(parent_front)!)).toBe(true)
    expect(await exists(paths.get(survivor_file)!)).toBe(true)
    for (const file_id of Object.values(survivor_texture)) {
      expect(await exists(paths.get(file_id)!)).toBe(true)
    }
    expect(await exists(paths.get(orphan_file)!)).toBe(true)
    expect(await exists(pool_file_path(config.storage_path, 'item', parent.id))).toBe(false)
    expect(await exists(pool_file_path(config.storage_path, 'item', child.id))).toBe(false)
    expect(await exists(pool_file_path(config.storage_path, 'item', survivor.id))).toBe(true)

    const second = await action(app, 'deleteItemsRecursiveWithFileCleanup', {
      root_ids: [survivor.id],
    })
    expect(second.deleted_ids).toEqual([survivor.id])
    expect(second.file_cleanup).toEqual({ removed: 8, missing: 0, failed: [] })
    expect(await exists(paths.get(child_file)!)).toBe(false)
    expect(await exists(paths.get(parent_front)!)).toBe(false)
    expect(await exists(paths.get(survivor_file)!)).toBe(false)
    for (const file_id of Object.values(survivor_texture)) {
      expect(await exists(paths.get(file_id)!)).toBe(false)
    }
    expect(await exists(paths.get(orphan_file)!)).toBe(true)
  } finally {
    await fs.rm(temp_dir, { recursive: true, force: true })
  }
})

test('file cleanup reports missing files and failures without breaking Item deletion', async () => {
  const temp_dir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-batch-cleanup-fail-'))
  const config = initConfig({
    http_port: 0,
    storage_path: path.join(temp_dir, 'storage'),
    filepool_path: path.join(temp_dir, 'files'),
  })
  try {
    const repo = await initRepositoryInstance(config)
    const app = createApi(repo)
    const missing_file = `${await repo.file_pool.requestFileNumber()}.jpg` as FileID
    const directory_file = await create_file(repo)
    const directory_path = repo.file_pool.getFilePath(directory_file)
    await fs.rm(directory_path)
    await fs.mkdir(directory_path)
    const item = await action(app, 'addItem', createForm({
      title: 'batch-missing-and-failed',
      original: missing_file,
      cover: directory_file,
    }))

    const result = await action(app, 'deleteItemsRecursiveWithFileCleanup', {
      root_ids: [item.id],
    })
    expect(result.deleted_ids).toEqual([item.id])
    expect(result.file_cleanup.removed).toBe(0)
    expect(result.file_cleanup.missing).toBe(1)
    expect(result.file_cleanup.failed).toHaveLength(1)
    expect(result.file_cleanup.failed[0].file_id).toBe(directory_file)
    expect(repo.itempool_op[0]().map.has(item.id)).toBe(false)
    expect(repo.file_cleanup_state.active).toBe(false)
  } finally {
    await fs.rm(temp_dir, { recursive: true, force: true })
  }
})

test('the cleanup gate blocks other actions and the batch action respects the repository lock', async () => {
  const temp_dir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-batch-cleanup-gate-'))
  const config = initConfig({
    http_port: 0,
    storage_path: path.join(temp_dir, 'storage'),
    filepool_path: path.join(temp_dir, 'files'),
  })
  try {
    const repo = await initRepositoryInstance(config)
    const app = createApi(repo)
    const item = await action(app, 'addItem', createForm({ title: 'batch-gate' }))

    repo.file_cleanup_state.active = true
    try {
      const blocked = await post_action(app, 'getItem', { item_id: item.id })
      expect(blocked.status).toBe(423)
      expect(JSON.parse(blocked.text).message).toContain('cleaning')
    } finally {
      repo.file_cleanup_state.active = false
    }

    await action(app, 'lock')
    try {
      const locked = await post_action(app, 'deleteItemsRecursiveWithFileCleanup', {
        root_ids: [item.id],
      })
      expect(locked.status).toBe(423)
      expect(repo.itempool_op[0]().map.has(item.id)).toBe(true)
    } finally {
      await action(app, 'unlock')
    }
  } finally {
    await fs.rm(temp_dir, { recursive: true, force: true })
  }
})

test('the existing recursive delete action still removes only Items and leaves files untouched', async () => {
  const temp_dir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-batch-cleanup-legacy-'))
  const config = initConfig({
    http_port: 0,
    storage_path: path.join(temp_dir, 'storage'),
    filepool_path: path.join(temp_dir, 'files'),
  })
  try {
    const repo = await initRepositoryInstance(config)
    const app = createApi(repo)
    const file_id = await create_file(repo)
    const file_path = repo.file_pool.getFilePath(file_id)
    const item = await action(app, 'addItem', createForm({
      title: 'legacy-delete',
      original: file_id,
    }))

    const result = await action(app, 'deleteItemRecursive', item.id)
    expect(result.deleted_ids).toEqual([item.id])
    await wait_for(
      async () => !await exists(pool_file_path(config.storage_path, 'item', item.id)),
      '旧删除接口持久化 Item 删除',
    )
    expect(await exists(file_path)).toBe(true)
  } finally {
    await fs.rm(temp_dir, { recursive: true, force: true })
  }
})

test('batch delete validates every root before deleting and deduplicates roots and files', async () => {
  const temp_dir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-batch-cleanup-validate-'))
  const config = initConfig({
    http_port: 0,
    storage_path: path.join(temp_dir, 'storage'),
    filepool_path: path.join(temp_dir, 'files'),
  })
  try {
    const repo = await initRepositoryInstance(config)
    const app = createApi(repo)
    const file_id = await create_file(repo)
    const file_path = repo.file_pool.getFilePath(file_id)
    const child = await action(app, 'addItem', createForm({
      title: 'validate-child',
      original: file_id,
      cover: file_id,
    }))
    const parent = await action(app, 'addItem', createForm({
      title: 'validate-parent',
      original: [child.id],
      cover: file_id,
    }))

    const empty = await delete_items_recursive_with_file_cleanup(repo, [])
    expect(empty).toEqual({
      message: 'done',
      deleted_ids: [],
      file_cleanup: { removed: 0, missing: 0, failed: [] },
    })

    await expect(delete_items_recursive_with_file_cleanup(repo, [child.id]))
      .rejects.toThrow(/can't delete/)
    expect(repo.itempool_op[0]().map.has(parent.id)).toBe(true)
    expect(repo.itempool_op[0]().map.has(child.id)).toBe(true)
    expect(await exists(file_path)).toBe(true)

    await expect(delete_items_recursive_with_file_cleanup(repo, [parent.id, 987654]))
      .rejects.toThrow(/not found/)
    expect(repo.itempool_op[0]().map.has(parent.id)).toBe(true)
    expect(repo.itempool_op[0]().map.has(child.id)).toBe(true)
    expect(await exists(file_path)).toBe(true)

    await expect(delete_items_recursive_with_file_cleanup(repo, [String(parent.id)]))
      .rejects.toThrow(/非法 ItemID/)
    expect(repo.itempool_op[0]().map.has(parent.id)).toBe(true)
    expect(repo.file_cleanup_state.active).toBe(false)

    const result = await delete_items_recursive_with_file_cleanup(
      repo,
      [parent.id, parent.id],
    )
    expect(result.deleted_ids).toEqual([parent.id, child.id])
    expect(result.file_cleanup).toEqual({ removed: 1, missing: 0, failed: [] })
    expect(repo.itempool_op[0]().map.has(parent.id)).toBe(false)
    expect(repo.itempool_op[0]().map.has(child.id)).toBe(false)
    expect(await exists(file_path)).toBe(false)
    expect(repo.file_cleanup_state.active).toBe(false)
  } finally {
    await fs.rm(temp_dir, { recursive: true, force: true })
  }
})
