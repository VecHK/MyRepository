import type { Item, ItemID } from 'server/core/Item'

export const ITEM_DRAG_MIME = 'application/x-repository-item-id'

export function has_item_drag_data(data_transfer: DataTransfer | null): boolean {
  return data_transfer !== null
    && Array.from(data_transfer.types).includes(ITEM_DRAG_MIME)
}

export function set_item_drag_data(data_transfer: DataTransfer, item: Item): void {
  data_transfer.effectAllowed = 'copy'
  data_transfer.setData(ITEM_DRAG_MIME, String(item.id))
  data_transfer.setData('text/plain', item.title)
}

export function get_item_drag_id(data_transfer: DataTransfer | null): ItemID | null {
  if (data_transfer === null) {
    return null
  }
  const value = data_transfer.getData(ITEM_DRAG_MIME)
  if (!/^\d+$/.test(value)) {
    return null
  }
  const id = Number(value)
  return Number.isSafeInteger(id) && id > 0 ? id as ItemID : null
}
