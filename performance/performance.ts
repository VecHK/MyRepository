import { Item_raw, itemID, parseRawItems } from '../src/server/core/Item'
import {addItem, createItemPool, deleteItem, updateItem} from '../src/server/core/ItemPool'
import { diffItemPoolMap, diffItemPoolMapFast } from '../src/server/core/Pool'
import { createForm, ItemOperation } from '../test/common'

function initPlainRawItem(id: number): Item_raw {
  return {
    ...createForm(),
    id: itemID(id),
    create_date: (new Date).toJSON(),
    update_date: (new Date).toJSON(),
  }
}

console.time('load data')

const items = [initPlainRawItem(1)]
for (let i = 2; i < 100_000; ++i) {
  items.push( initPlainRawItem(i) )
}

const pool = createItemPool(parseRawItems(items))

console.timeEnd('load data')

const [new_item, new_pool] = addItem(pool, createForm({
  title: 'new'
}))

const deleted_pool = deleteItem(pool, 55743)

const [getPool, op] = ItemOperation(pool)

op(updateItem, 15744, { title: 'uuupua' })
op(updateItem, 24744, { title: 'uuupua' })
op(updateItem, 47244, { title: 'uuupua' })
op(updateItem, 75744, { title: 'uuupua' })

function repeat(c: number, fn: () => void) {
  for (let i = 0; i < c; ++i) fn()
}

const test_count = 100

console.time('diffItemPoolMap adds')
repeat(test_count, () => {
  diffItemPoolMap(new_pool.map, pool.map)
})
console.timeEnd('diffItemPoolMap adds')

console.time('diffItemPoolMap dels')
repeat(test_count, () => {
  diffItemPoolMap(deleted_pool.map, pool.map)
})
console.timeEnd('diffItemPoolMap dels')

console.time('diffItemPoolMap changes')
repeat(test_count, () => {
  diffItemPoolMap(getPool().map, pool.map)
})
console.timeEnd('diffItemPoolMap changes')

console.time('diffItemPoolMapFast adds')
repeat(test_count, () => {
  diffItemPoolMapFast(new_pool, pool)
})
console.timeEnd('diffItemPoolMapFast adds')

console.time('diffItemPoolMapFast dels')
repeat(test_count, () => {
  diffItemPoolMapFast(deleted_pool, pool)
})
console.timeEnd('diffItemPoolMapFast dels')

console.time('diffItemPoolMapFast changes')
repeat(test_count, () => {
  diffItemPoolMapFast(getPool(), pool)
})
console.timeEnd('diffItemPoolMapFast changes')
