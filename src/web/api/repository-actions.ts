import type { ActionName, ActionPayload, ActionRouteTable } from 'server/api'
import type { Item, ItemID } from '../../shared/item'
import { isDocumentRole } from '../../shared/item'
import { notify_item_updated, notify_items_deleted } from '../views/Library/shared/item-updates'
import { invalidate, itemCache, rebasePatch } from './item-store'

type Result<N extends ActionName> = Awaited<ReturnType<ActionRouteTable[N]>>
type Send = <N extends ActionName>(action: N, payload?: ActionPayload<N>) => Promise<Result<N>>

// Pause other panes during each server lock window. The bulk runner must still
// be able to load its next chunk with getItems and release the lock in finally.
export class RepositoryGate {
  private gate?: Promise<void>
  private release?: () => void
  private active = new Set<Promise<unknown>>()

  async run<T>(action: ActionName, send: () => Promise<T>): Promise<T> {
    if (action === 'getStatus') return send()
    if (action === 'unlock') {
      try { return await send() } finally { this.resume() }
    }
    if (action === 'getItems' || action === 'updateInLock' || action === 'migrateBulkPackInLock') return send()
    while (this.gate) await this.gate
    if (action === 'lock') {
      this.gate = new Promise(resolve => { this.release = resolve })
      await Promise.allSettled(this.active)
      try { return await send() } catch (error) {
        this.resume()
        throw error
      }
    }
    const task = send()
    this.active.add(task)
    try { return await task } finally { this.active.delete(task) }
  }

  private resume() {
    this.gate = undefined
    this.release?.()
    this.release = undefined
  }
}

const gate = new RepositoryGate()
const bulkIds = new Set<ItemID>()
const reads = new Set<ActionName>([
  'getItem', 'getItems', 'filterList', 'listingItemAdvanced', 'listingItemAdvancedIds',
  'getItemByAlias', 'getItemByGlobalId',
  'getTag', 'getTagByName', 'searchTag', 'searchTagPage', 'getQuickTags',
  'getDocumentTree', 'getItemText', 'getTagIfNoexistsWillCreateIt',
])

function rowsOf(action: ActionName, value: unknown): Item[] {
  if (!value || action === 'listingItemAdvancedIds' || action === 'getDocumentTree' || action === 'getItemText') return []
  if (action === 'searchTagPage') return (value as Result<'searchTagPage'>).tags
  return Array.isArray(value) ? value : [value as Item]
}

function changed(item: Item) {
  itemCache.publish([item])
  if (item.kind === 'repository-options') return
  notify_item_updated(item)
  invalidate('items')
  if (item.role === 'tag') invalidate('tags')
  if (isDocumentRole(item.role)) invalidate('tree')
}

function removed(ids: ItemID[]) {
  if (ids.some(id => itemCache.get(id)?.role === 'tag')) invalidate('tags')
  itemCache.publish([], ids)
  notify_items_deleted(ids)
  invalidate('items', 'relations', 'tree')
}

export function repositoryAction<N extends ActionName>(send: Send, action: N, payload?: ActionPayload<N>, original?: Item): Promise<Result<N>> {
  const input = payload as { id?: ItemID; item_id?: ItemID; tag_id?: ItemID }
  const id = action === 'deleteItem' || action === 'deleteItemRecursive' ? payload as ItemID
    : input?.id ?? input?.item_id ?? input?.tag_id
  const before = original ?? (id && itemCache.get(id))
  if (reads.has(action)) {
    return gate.run(action, () => itemCache.read(`${action}:${JSON.stringify(payload)}`,
      () => send(action, payload), result => {
        const rows = rowsOf(action, result)
        if (action === 'getTagIfNoexistsWillCreateIt' && rows.length && !itemCache.get(rows[0].id)) {
          invalidate('tags')
        }
        return rows
      }))
  }
  const run = () => gate.run<Result<N>>(action, async (): Promise<Result<N>> => {
    let requestPayload = payload
    if (action === 'updateItem' && before && id) {
      const latest = itemCache.get(id)
      if (latest && latest !== before && latest.kind !== 'repository-options') {
        const { data } = payload as ActionPayload<'updateItem'>
        requestPayload = { id, data: rebasePatch(before, latest, data) } as ActionPayload<N>
      }
    }
    const result = await send(action, requestPayload)
    switch (action) {
      case 'updateInLock':
        if (id) bulkIds.add(id)
        break
      case 'unlock': {
        const ids = [...bulkIds]
        bulkIds.clear()
        if (ids.length) {
          for (let offset = 0; offset < ids.length; offset += 250) {
            const rows = await send('getItems', ids.slice(offset, offset + 250)).catch(() => [])
            itemCache.publish(rows)
            rows.forEach(notify_item_updated)
          }
          invalidate('items', 'relations', 'tags')
        }
        break
      }
      case 'deleteItemRecursive': removed((result as Result<'deleteItemRecursive'>).deleted_ids); break
      case 'deleteTag':
      case 'deleteItem':
        if (id) removed([id])
        if (action === 'deleteTag' || before?.role === 'tag') invalidate('tags')
        break
      case 'ensureRepositoryOptionsAlias':
      case 'setItemViewed':
        changed(result as Item)
        break
      case 'moveDocumentNode':
      case 'addItem':
      case 'newTag':
        changed(result as Item)
        invalidate('relations')
        break
      case 'updateTag':
      case 'updateItem':
      case 'updateItemText': {
        if (!id) break
        const patch = (payload as ActionPayload<'updateItem'>).data
        const patch_attributes = patch !== undefined && 'attributes' in patch
          ? patch.attributes
          : undefined
        if (before?.kind === 'repository-options' && patch_attributes) {
          itemCache.publish([{ ...before, attributes: patch_attributes }])
          break
        }
        // A failed metadata read must never turn a successful write into a retry.
        const updated = await send('getItem', { item_id: id }).catch(() => null)
        if (action === 'updateItemText') {
          if (updated) itemCache.publish([updated])
          invalidate('items')
        } else if (updated) changed(updated)
        else invalidate('items', 'tree', 'tags')
        if (patch && ('children' in patch || 'tags' in patch)) invalidate('relations')
        break
      }
    }
    return result
  })
  return id && action !== 'updateInLock' ? itemCache.enqueue(id, run) : run()
}
