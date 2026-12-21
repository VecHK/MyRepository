import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import request from 'supertest'
import { expect, test } from 'vitest'

import { createApi } from '../../src/server/legacy/api'
import { initConfig } from '../../src/server/legacy/init/config'
import { initRepositoryInstance } from '../../src/server/legacy/init/repository'
import { parseRawItems } from '../../src/server/legacy/core/Item'
import {
  createItemPool,
  getItem,
  updateItemInLock,
} from '../../src/server/legacy/core/ItemPool'
import { ItemOperation, createForm, generateRawItems } from './common'

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

async function waitFor(check: () => Promise<boolean>, message: string) {
  const started_at = Date.now()
  while (Date.now() - started_at < 2000) {
    if (await check()) {
      return
    }
    await sleep(20)
  }
  throw new Error(`等待超时：${message}`)
}

test('updateItemInLock keeps the date and update_date index order', async () => {
  const [getPool, op] = ItemOperation(
    createItemPool(parseRawItems(generateRawItems()))
  )
  const before_pool = getPool()
  const item_id = before_pool.index.update_date[2]
  const before_item = getItem(before_pool, item_id)

  await sleep(20)
  op(updateItemInLock, item_id, {
    title: 'without update date',
    release_date: '2001-02-03T04:05:06.000Z',
  })

  const after_pool = getPool()
  const after_item = getItem(after_pool, item_id)
  expect(after_item.title).toBe('without update date')
  expect(after_item.release_date?.toISOString()).toBe('2001-02-03T04:05:06.000Z')
  expect(after_item.update_date).toEqual(before_item.update_date)
  expect(after_pool.index.update_date).toEqual(before_pool.index.update_date)
  expect(after_pool.index.release_date).not.toEqual(before_pool.index.release_date)
})

function itemFilePath(storage_path: string, id: number) {
  const split = Math.floor(id / 4000) * 4000
  return path.join(storage_path, 'item-pool', String(split), `${id}.json`)
}

async function readJson(file_path: string) {
  return JSON.parse(await fs.readFile(file_path, 'utf8'))
}

test('lock blocks other actions, updateInLock stays in memory, unlock flushes one full diff', async () => {
  const temp_dir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-item-lock-'))
  const config = initConfig({
    http_port: 0,
    storage_path: path.join(temp_dir, 'storage'),
    filepool_path: path.join(temp_dir, 'files'),
  })

  try {
    const repo = await initRepositoryInstance(config)
    const app = createApi(repo)

    const postAction = (action_name: string, payload: unknown) => request(app.callback())
      .post('/action')
      .send({ action: action_name, payload })

    const okAction = async (action_name: string, payload?: unknown) => {
      const response = await postAction(action_name, payload)
      expect(response.status, `${action_name}: ${response.text}`).toBe(200)
      return JSON.parse(response.text)
    }

    const child_a = await okAction('addItem', createForm({ title: 'child-a' }))
    const child_b = await okAction('addItem', createForm({ title: 'child-b' }))
    const parent = await okAction('addItem', createForm({
      title: 'parent-before',
      original: [child_a.id],
    }))

    const child_a_path = itemFilePath(config.storage_path, child_a.id)
    const child_b_path = itemFilePath(config.storage_path, child_b.id)
    const parent_path = itemFilePath(config.storage_path, parent.id)

    await waitFor(async () => {
      try {
        const parent_raw = await readJson(parent_path)
        const child_a_raw = await readJson(child_a_path)
        const child_b_raw = await readJson(child_b_path)
        return (
          parent_raw.title === 'parent-before' &&
          parent_raw.original?.[0] === child_a.id &&
          child_a_raw.parent === parent.id &&
          child_b_raw.parent === null
        )
      } catch {
        return false
      }
    }, '锁定前的关系与文件状态')

    const before_pool = repo.itempool_op[0]()
    const before_update_dates = new Map(
      [parent.id, child_a.id, child_b.id].map(id => [
        id,
        getItem(before_pool, id).update_date,
      ]),
    )
    const before_update_order = before_pool.index.update_date
    const before_raw_update_dates = new Map(
      await Promise.all(
        [parent_path, child_a_path, child_b_path].map(async file_path => {
          const raw = await readJson(file_path)
          return [raw.id, raw.update_date] as const
        }),
      ),
    )

    await sleep(20)
    await okAction('lock')
    expect(repo.item_lock_state.item_pool_snapshot).not.toBeNull()

    await okAction('updateInLock', {
      id: parent.id,
      data: {
        title: 'parent-after',
        original: [child_b.id],
      },
    })

    const after_pool = repo.itempool_op[0]()
    expect(getItem(after_pool, parent.id).title).toBe('parent-after')
    expect(getItem(after_pool, parent.id).original).toEqual([child_b.id])
    expect(getItem(after_pool, child_a.id).parent).toBeNull()
    expect(getItem(after_pool, child_b.id).parent).toBe(parent.id)
    expect(after_pool.index.update_date).toEqual(before_update_order)
    for (const [id, before_date] of before_update_dates) {
      expect(getItem(after_pool, id).update_date).toEqual(before_date)
    }

    await sleep(100)
    for (const file_path of [parent_path, child_a_path, child_b_path]) {
      const raw = await readJson(file_path)
      expect(raw.update_date).toBe(before_raw_update_dates.get(raw.id))
    }
    expect((await readJson(parent_path)).title).toBe('parent-before')
    expect((await readJson(parent_path)).original?.[0]).toBe(child_a.id)

    for (const [action_name, payload] of [
      ['getItem', { item_id: parent.id }],
      ['getQuickTags', undefined],
      ['getServerStatus', undefined],
      ['updateItem', { id: parent.id, data: { title: 'must be blocked' } }],
      ['lock', undefined],
    ] as const) {
      const response = await postAction(action_name, payload)
      expect(response.status, `${action_name} while locked`).toBe(423)
      expect(JSON.parse(response.text).message).toBe('repository is locked')
    }
    expect(getItem(repo.itempool_op[0](), parent.id).title).toBe('parent-after')

    await okAction('unlock')
    expect(repo.item_lock_state.item_pool_snapshot).toBeNull()
    await okAction('getItem', { item_id: parent.id })

    await waitFor(async () => {
      try {
        const parent_raw = await readJson(parent_path)
        const child_a_raw = await readJson(child_a_path)
        const child_b_raw = await readJson(child_b_path)
        return (
          parent_raw.title === 'parent-after' &&
          parent_raw.original?.[0] === child_b.id &&
          child_a_raw.parent === null &&
          child_b_raw.parent === parent.id
        )
      } catch {
        return false
      }
    }, 'unlock 全量 diff 写入')

    const after_unlock_raw = new Map(
      await Promise.all(
        [parent_path, child_a_path, child_b_path].map(async file_path => {
          const raw = await readJson(file_path)
          return [raw.id, raw.update_date] as const
        }),
      ),
    )
    for (const [id, before_date] of before_raw_update_dates) {
      expect(after_unlock_raw.get(id)).toBe(before_date)
    }

    const restarted = await initRepositoryInstance(config)
    expect(restarted.item_lock_state.item_pool_snapshot).toBeNull()
    expect(getItem(restarted.itempool_op[0](), parent.id).title).toBe('parent-after')
    expect(getItem(restarted.itempool_op[0](), parent.id).original).toEqual([child_b.id])
    expect(getItem(restarted.itempool_op[0](), child_a.id).parent).toBeNull()
    expect(getItem(restarted.itempool_op[0](), child_b.id).parent).toBe(parent.id)
    expect(getItem(restarted.itempool_op[0](), parent.id).update_date).toEqual(
      before_update_dates.get(parent.id)
    )
  } finally {
    await fs.rm(temp_dir, { recursive: true, force: true })
  }
})
