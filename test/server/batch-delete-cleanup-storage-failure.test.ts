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

function pool_file_path(storage_path: string, id: number) {
  const split = Math.floor(id / 4000) * 4000
  return path.join(storage_path, 'item-pool', `${split}`, `${id}.json`)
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

test('a failed Item persistence flush prevents file cleanup', async () => {
  const temp_dir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-batch-cleanup-storage-fail-'))
  const config = initConfig({
    http_port: 0,
    storage_path: path.join(temp_dir, 'storage'),
    filepool_path: path.join(temp_dir, 'files'),
  })
  try {
    const repo = await initRepositoryInstance(config)
    const app = createApi(repo)
    const file_id = `${await repo.file_pool.requestFileNumber()}.jpg` as FileID
    const file_path = repo.file_pool.getFilePath(file_id)
    await repo.file_pool.saveFile(file_id, Buffer.from('keep-me-on-failure'))
    const response = await request(app.callback())
      .post('/action')
      .send({ action: 'addItem', payload: createForm({ title: 'persist-failure', original: file_id }) })
    expect(response.status, response.text).toBe(200)
    const item = JSON.parse(response.text) as { id: number }
    const item_path = pool_file_path(config.storage_path, item.id)
    await wait_for(() => exists(item_path), '初始 Item 文件写入')

    // Make the storage driver's delete fail after the in-memory deletion.
    await fs.rm(item_path)
    await fs.mkdir(item_path)

    await expect(delete_items_recursive_with_file_cleanup(repo, [item.id]))
      .rejects.toThrow(/持久化失败.*未清理任何文件/)
    expect(await exists(file_path)).toBe(true)
    expect(repo.file_cleanup_state.active).toBe(false)
  } finally {
    await fs.rm(temp_dir, { recursive: true, force: true })
  }
})
