import type { Item, ItemID } from 'server/core/Item'

export function orderGalleryChildItems(
  child_ids: readonly ItemID[],
  children: readonly Item[],
): Item[] {
  const children_by_id = new Map(children.map(child => [child.id, child]))
  return child_ids.flatMap(id => {
    const child = children_by_id.get(id)
    return child === undefined ? [] : [child]
  })
}
