import { expect, test, vi } from 'vitest'
import { itemID, type ContentItemView, type TagItemView } from '../../src/shared/item'
import { itemCache, ItemCache, rebasePatch, changes, invalidate } from '../../src/web/api/item-store'
import { repositoryAction, RepositoryGate } from '../../src/web/api/repository-actions'

const id = itemID(5)
function item(title: string): ContentItemView {
  return {
    id, title, role: 'doc', kind: null, attributes: {}, tags: [], children: [],
    blob_id: null, blob: null, cover: null, create_date: new Date(1), update_date: new Date(2),
    parent_id: itemID(1), order_index: 0, release_date: null,
  }
}

function tag_item(title: string, attributes: TagItemView['attributes']): TagItemView {
  return {
    id, title, role: 'tag', kind: null, attributes,
    parent_id: null, order_index: null, blob_id: null, blob: null, cover: null,
    children: [], release_date: null, create_date: new Date(1), update_date: new Date(2),
  }
}

test('marking viewed updates both pane subscribers and survives a stale progress write', async () => {
  vi.useFakeTimers()
  const before = { ...item('book'), role: 'entity' as const, children: [itemID(6)] }
  const updated = { ...before, attributes: { viewed_at: 1234 } }
  const send = vi.fn().mockResolvedValue(updated)
  itemCache.publish([before])
  const first = vi.fn()
  const second = vi.fn()
  const unsubscribe = [itemCache.store.subscribe(first), itemCache.store.subscribe(second)]
  const revision = changes.getState().items
  try {
    await repositoryAction(send, 'setItemViewed', { item_id: id, viewed: true })
    for (const pane of [first, second]) expect(pane.mock.calls[0][0].get(id)).toEqual(updated)
    expect(rebasePatch(before, itemCache.get(id)!, { attributes: { last_read_position: 6 } }))
      .toEqual({ attributes: { viewed_at: 1234, last_read_position: 6 } })
    await vi.advanceTimersByTimeAsync(80)
    expect(changes.getState().items).toBe(revision + 1)
  } finally {
    unsubscribe.forEach(off => off())
    itemCache.publish([], [id])
    changes.setState({ items: revision })
    vi.useRealTimers()
  }
})

test('overlapping reads coalesce; later writes and deletion win over slow results', async () => {
  const cache = new ItemCache()
  const delay = Promise.withResolvers<ContentItemView[]>()
  const fetch = vi.fn(() => delay.promise)
  const read = () => cache.read('same query', fetch, rows => rows)
  const first = read()
  expect(read()).toBe(first)
  expect(fetch).toHaveBeenCalledTimes(1)
  cache.publish([item('renamed')])
  const second = read()
  expect(second).not.toBe(first)
  cache.publish([], [id])
  delay.resolve([item('older')])
  await Promise.all([first, second])
  expect(cache.get(id)).toBeUndefined()
  cache.publish([item('reused')])
  expect(cache.get(id)?.title).toBe('reused')
})

test('same-id write queue survives errors and merges independent tag and attribute edits', async () => {
  const cache = new ItemCache()
  const before = { ...item('A'), attributes: { a: 1, b: 2 }, tags: [itemID(1)] }
  const latest = { ...before, attributes: { a: 1, b: 9 }, tags: [itemID(1), itemID(2)] }
  const op = cache.enqueue(id, async () => {
    cache.publish([latest])
    throw new Error('retry')
  })
  const next = cache.enqueue(id, async () => rebasePatch(before, cache.get(id)!, {
    attributes: { a: 3, b: 2 }, tags: [itemID(3)],
  }))
  await expect(op).rejects.toThrow('retry')
  expect(await next).toEqual({ attributes: { a: 3, b: 9 }, tags: [3, 2] })
})

test('updateTag sends only its attribute patch even when the cached tag is newer', async () => {
  vi.useFakeTimers()
  const previous_changes = changes.getState()
  const before = tag_item('tag', { quick_tag_order: 0, tag_color: 'red', reference_count: 0 })
  const latest = tag_item('tag', { quick_tag_order: 1, tag_color: 'red', reference_count: 2 })
  const updated = tag_item('tag', { quick_tag_order: 1, tag_color: 'blue', reference_count: 2 })
  const send = vi.fn(async (action: string, payload: unknown) => {
    if (action === 'updateTag') return { message: 'done' }
    if (action === 'getItem') return updated
    throw new Error(`unexpected action: ${action}`)
  })
  itemCache.publish([latest])
  try {
    await repositoryAction(send, 'updateTag', {
      id,
      data: { attributes: { tag_color: 'blue' } },
    }, before)
    expect(send).toHaveBeenNthCalledWith(1, 'updateTag', {
      id,
      data: { attributes: { tag_color: 'blue' } },
    })
    await vi.advanceTimersByTimeAsync(80)
  } finally {
    itemCache.publish([], [id])
    changes.setState(previous_changes)
    vi.useRealTimers()
  }
})

test('normalized cache retains pinned items and evicts old entries once panes release them', () => {
  const cache = new ItemCache()
  cache.publish([item('pinned')])
  const unpin = cache.pin([id])
  const rows = Array.from({ length: 2050 }, (_, i) => ({ ...item('other'), id: itemID(i + 10) }))
  cache.publish(rows)
  expect(cache.get(id)?.title).toBe('pinned')
  unpin()
  cache.publish([rows[0]])
  expect(cache.get(id)).toBeUndefined()
})

test('batch refreshes merge without losing distinct invalidations', async () => {
  vi.useFakeTimers()
  const refresh = vi.fn()
  const off = changes.subscribe(refresh)
  try {
    invalidate('items', 'tree')
    invalidate('items', 'tags')
    await vi.advanceTimersByTimeAsync(80)
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(changes.getState()).toMatchObject({ items: 1, tree: 1, tags: 1 })
  } finally {
    off()
    vi.useRealTimers()
  }
})

test('bulk lock drains current work, allows chunk loads and resumes ordinary saves on unlock', async () => {
  const gate = new RepositoryGate()
  const events: string[] = []
  const prior = Promise.withResolvers<void>()
  const running = gate.run('updateItem', () => prior.promise)
  const lock = gate.run('lock', async () => events.push('locked'))
  const save = gate.run('updateItemText', async () => events.push('saved'))
  expect(events).toEqual([])
  prior.resolve()
  await Promise.all([running, lock])
  await gate.run('getItems', async () => events.push('items'))
  await gate.run('updateInLock', async () => events.push('write'))
  await gate.run('unlock', async () => events.push('released'))
  await save
  expect(events).toEqual(['locked', 'items', 'write', 'released', 'saved'])
  await expect(gate.run('lock', async () => { throw new Error('busy') })).rejects.toThrow('busy')
  await expect(gate.run('getItem', async () => 1)).resolves.toBe(1)
})
