import type { ItemID } from '../../../../shared/item'

export function insert_child_at_anchor(
  original: readonly ItemID[],
  child_id: ItemID,
  anchor_id: ItemID | null,
): ItemID[] {
  const next = [...original]
  const anchor_index = anchor_id === null ? -1 : next.indexOf(anchor_id)
  next.splice(anchor_index === -1 ? next.length : anchor_index, 0, child_id)
  return next
}

export function move_child_to_anchor(
  original: readonly ItemID[],
  child_id: ItemID,
  anchor_id: ItemID | null,
): ItemID[] {
  if (!original.includes(child_id) || anchor_id === child_id) {
    return [...original]
  }
  const next = original.filter(id => id !== child_id)
  const anchor_index = anchor_id === null ? -1 : next.indexOf(anchor_id)
  next.splice(anchor_index === -1 ? next.length : anchor_index, 0, child_id)
  return next
}

export function same_item_order(
  left: readonly ItemID[],
  right: readonly ItemID[],
): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index])
}
