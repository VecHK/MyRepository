import type { Item, ItemID } from '../../../shared/item'

export function hasChildItems(item: Item): boolean {
  return item.children.length > 0
}

export function getCoverFlowActiveItem(items: readonly Item[], selected: readonly ItemID[]): Item | null {
  for (let index = selected.length - 1; index >= 0; index--) {
    const item = items.find(candidate => candidate.id === selected[index])
    if (item) return item
  }
  return items[0] ?? null
}

export function getCoverFlowTagEditorItems(
  active_selected_items: Item[],
  active_item: Item,
): Item[] {
  return active_selected_items.length > 0
    ? active_selected_items
    : [active_item]
}

export function getSelectedRootItems(
  items: Item[],
  selected_ids: ItemID[],
): Item[] {
  const item_map = new Map(items.map(item => [item.id, item]))
  const selected_id_set = new Set(selected_ids)

  return items.filter(item => {
    if (!selected_id_set.has(item.id)) {
      return false
    }

    let parent_id = item.parent_id
    while (parent_id !== null) {
      if (selected_id_set.has(parent_id)) {
        return false
      }
      const parent_item = item_map.get(parent_id)
      if (parent_item === undefined) {
        break
      }
      parent_id = parent_item.parent_id
    }
    return true
  })
}
