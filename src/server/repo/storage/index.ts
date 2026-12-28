import { TagPool, getTag } from '../../core/TagPool'
import { Item, ItemID } from '../../core/Item'
import { ItemPool, getItem } from '../../core/ItemPool'
import { PoolOperation, diffItemPoolMap, diffItemPoolMapFast, diffTagPoolMap } from '../../core/Pool'
import { Tag } from '../../core/Tag'
import { PoolStorage } from './init/v2'
import { Signal } from 'vait'

let has_failure: Error | null = null

const ConsolePrinter = (slient: boolean, printer: (...args: any[]) => void) => (
  (...args: any[]) => {
    if (!slient) {
      printer(...args)
    }
  }
)

export function ApplyItemStorage({
  item_pool,
  slient,
  storageQueue
}: {
  item_pool: ItemPool,
  slient: boolean,
  storageQueue: ReturnType<typeof PoolStorage>['item']['queue'],
}) {
  const log = ConsolePrinter(slient, console.log)
  const error = ConsolePrinter(slient, console.error)

  storageQueue.queuePool.signal.ERROR.receive(({
    id, payload: type, error: cause
  }) => {
    has_failure = new Error(`item storage ${type} failure(id=${id})`, { cause })
  })

  function enqueue_diff(
    current_item_pool: ItemPool,
    adds: ItemID[],
    dels: ItemID[],
    changes: ItemID[],
  ) {
    const adds_key = adds.join('|')
    const dels_key = dels.join('|')
    const changes_key = changes.join('|')

    adds.length && log('adds count:', adds.length)
    dels.length && log('dels count:', dels.length)
    changes.length && log('changes count:', changes.length)

    if (adds.length) {
      // console.time(`items(${adds_key}) added.`)
      adds.map(id => getItem(current_item_pool, id)).forEach(
        storageQueue.create
      )
    }

    if (dels.length) {
      // console.time(`item(${dels_key}) deleted.`)
      dels.forEach(
        storageQueue.delete
      )
    }

    if (changes.length) {
      // console.time(`item(${changes_key}) updated.`)
      changes.map(id => getItem(current_item_pool, id)).forEach(
        storageQueue.update
      )
    }
  }

  const [itemPool, itemOp, setItemPool] = PoolOperation<ItemPool, Item>(
    item_pool,
    (opfn, prev) => {
      if (has_failure) {
        console.error(has_failure)
        throw new Error('has failure')
      }

      slient || console.time('diffItemPoolMapFast')
      const diff = diffItemPoolMapFast(itemPool(), prev)
      slient || console.timeEnd('diffItemPoolMapFast')

      enqueue_diff(itemPool(), diff.adds, diff.dels, diff.changes)
    }
  )

  function sync_full_diff(prev_pool: ItemPool) {
    if (has_failure) {
      console.error(has_failure)
      throw new Error('has failure')
    }

    const current_pool = itemPool()
    const diff = diffItemPoolMap(current_pool.map, prev_pool.map)
    enqueue_diff(
      current_pool,
      Array.from(diff.adds.keys()),
      Array.from(diff.dels.keys()),
      Array.from(diff.changes.keys()),
    )
  }

  async function wait_for_pending_storage() {
    const queuePool = storageQueue.queuePool
    queuePool.addTask(0 as ItemID, 'other', () => Promise.resolve())
    await Signal.wait(queuePool.signal.ALL_DONE)
    if (has_failure) {
      throw has_failure
    }
  }

  return [itemPool, itemOp, setItemPool, sync_full_diff, wait_for_pending_storage] as const
}

export function ApplyTagStorage({
  tag_pool,
  slient,
  storageQueue
}: {
  tag_pool: TagPool,
  slient: boolean,
  storageQueue: ReturnType<typeof PoolStorage>['tag']['queue']
}) {
  const log = ConsolePrinter(slient, console.log)
  const error = ConsolePrinter(slient, console.error)

  storageQueue.queuePool.signal.ERROR.receive(({
    id, payload: type, error: cause
  }) => {
    has_failure = new Error(`tag storage ${type} failure(id=${id})`, { cause })
  })

  const [tagPool, tagOp, setTagPool] = PoolOperation<TagPool, Tag>(
    tag_pool,
    (opfn, prev) => {
      if (has_failure) {
        console.error(has_failure)
        throw new Error('has failure')
      }

      const diff = diffTagPoolMap(tagPool().map, prev.map)
      for (const tag_id of diff.adds.keys()) {
        const new_tag = getTag(tagPool(), tag_id)
        storageQueue.create(new_tag)
      }
      for (const tag_id of diff.dels.keys()) {
        storageQueue.delete(tag_id)
      }
      for (const tag_id of diff.changes.keys()) {
        storageQueue.update(getTag(tagPool(), tag_id))
      }
    }
  )
  return [tagPool, tagOp, setTagPool] as const
}
