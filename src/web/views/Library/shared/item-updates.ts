import type { Item } from 'server/core/Item'

type ItemUpdateListener = (item: Item) => void

const item_update_listeners = new Set<ItemUpdateListener>()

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
