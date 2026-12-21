import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { vi } from 'vitest'
import { itemPoolStorage } from '../../../src/server/legacy/repo/storage/init/v2'
import { ApplyItemStorage } from '../../../src/server/legacy/repo/storage'
import { addItem, createItemPool, getItem, updateItem } from '../../../src/server/legacy/core/ItemPool'
import { createForm } from '../common'
import { Item, ItemID, Item_raw, itemID } from '../../../src/server/legacy/core/Item'
import { Signal, timeout } from 'vait'
import { Driver, StorageQueue } from '../../../src/server/legacy/repo/storage/storage-queue'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const test_path = path.join(__dirname, './test-path')

beforeEach(() => {
  fs.rmSync(test_path, { recursive: true, force: true })
  fs.mkdirSync(test_path)
})

vi.setConfig({ testTimeout: 30000 })

test('写入是原子操作', async () => {
  const item_pool = createItemPool([])
  const itemStorage = itemPoolStorage(test_path)
  const [itemPool, itemOp] = ApplyItemStorage({
    item_pool,
    slient: true,
    storageQueue: itemStorage.queue
  })

  for (let i = 0; i < 10; ++i) {
    const new_item = itemOp(addItem, createForm({ title: '' }))
    for (let i = 0; i < 100; ++i) {
      itemOp(updateItem, new_item.id, { title: `${i}` })
    }
  }

  const items_raw = await itemStorage.readAll()
  expect(items_raw.length).toBe(itemPool().map.size)

  for (const raw_item of items_raw) {
    expect( itemPool().map.has(raw_item.id) ).toBe(true)
    const item = getItem(itemPool(), raw_item.id)
    expect(raw_item.id).toBe(item.id)
    expect(raw_item.title).toBe('99')
  }
})

function virtualDriver(): Driver<ItemID, Item> {
  function Delay<A, R>(fn: (...args: A[]) => R): (...args: A[]) => Promise<R> {
    return (...args) => (
      timeout( Math.floor(Math.random() * 10) )
        .then(() => fn(...args))
    )
  }

  const map = new Map<ItemID, Item>()

  return {
    readRaw: Delay((id) => {
      const item = map.get(id)
      if (item === undefined) {
        throw Error('item notfound')
      } else {
        return JSON.stringify(item)
      }
    }),
    create: Delay((item) => {
      if (map.has(item.id)) {
        throw Error('item exists')
      } else {
        map.set(item.id, item)
      }
    }),
    delete: Delay((id) => {
      if (!map.has(id)) {
        throw Error('item notfound')
      } else {
        map.delete(id)
      }
    }),
    update: Delay((item) => {
      if (!map.has(item.id)) {
        throw Error('item notfound')
      } else {
        map.set(item.id, item)
      }
    }),
  }
}

test('随机写入', async () => {
  const item_pool = createItemPool([])
  const itemStorageQueue = StorageQueue(virtualDriver())

  const [ itemPool, itemOp ] = ApplyItemStorage({
    item_pool,
    slient: true,
    storageQueue: itemStorageQueue,
  })
  for (let i = 0; i < 500; ++i) {
    const item = itemOp(addItem, createForm({ title: `${i}` }))
    for (let j = 0; j < 100; ++j) {
      itemOp(updateItem, item.id, { title: `${i}-${j}` })
    }
  }

  await Signal.wait(itemStorageQueue.queuePool.signal.ALL_DONE)

  expect(itemPool().latest_id).toBe(500)

  for (const item of itemPool().map.values()) {
    const raw = await itemStorageQueue.driver.readRaw(item.id)
    const raw_item = JSON.parse(raw) as Item_raw
    expect( raw_item.id ).toBe(item.id)
    expect( raw_item.title ).toBe(item.title)
  }
})

test('文件读写任务失败时 Promise 仍然 reject', async () => {
  const item = addItem(createItemPool([]), createForm({ title: 'bad json' }))[0]
  const itemStorage = itemPoolStorage(test_path)
  await itemStorage.driver.create(item)

  let json_path = ''
  const pending_dirs = [test_path]
  while (pending_dirs.length > 0) {
    const dir = pending_dirs.pop()
    if (dir === undefined) {
      break
    }
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const entry_path = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        pending_dirs.push(entry_path)
      } else if (entry.name.endsWith('.json')) {
        json_path = entry_path
      }
    }
  }
  expect(json_path).not.toBe('')
  fs.writeFileSync(json_path, '{invalid')

  await expect(itemStorage.readAllIgnoreSequence()).rejects.toBeInstanceOf(SyntaxError)
})
