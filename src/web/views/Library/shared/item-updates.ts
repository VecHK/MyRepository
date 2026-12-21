import type { Item, ItemID } from '../../../../shared/item'

type ItemUpdateListener = (item: Item) => void
type ItemDeletionListener = (item_ids: readonly ItemID[]) => void

const item_update_listeners = new Set<ItemUpdateListener>()
const item_deletion_listeners = new Set<ItemDeletionListener>()

export function notify_item_updated(item: Item): void {
  for (const listener of [...item_update_listeners]) {
    listener(item)
  }
}

export function subscribe_item_updates(listener: ItemUpdateListener): () => void {
  item_update_listeners.add(listener)
  return () => {
    item_update_listeners.delete(listener)
  }
}

export function notify_items_deleted(item_ids: readonly ItemID[]): void {
  if (item_ids.length === 0) {
    return
  }
  for (const listener of [...item_deletion_listeners]) {
    listener(item_ids)
  }
}

export function subscribe_item_deletions(listener: ItemDeletionListener): () => void {
  item_deletion_listeners.add(listener)
  return () => {
    item_deletion_listeners.delete(listener)
  }
}
