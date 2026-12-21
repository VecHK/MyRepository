import type { Item } from '../../shared/item'
import type { TagID } from '../../shared/tag'

export type TagSelectionOption = {
  value: TagID
  isCommon?: boolean
}

export function buildTagSelectionUpdate(
  selected_items: ReadonlyArray<Pick<Item, 'id' | 'tags'>>,
  selected_options: ReadonlyArray<TagSelectionOption>,
): Array<Pick<Item, 'id' | 'tags'>> {
  const common_tag_ids = selected_options
    .filter(option => option.isCommon)
    .map(option => option.value)
  const private_tag_ids = selected_options
    .filter(option => !option.isCommon)
    .map(option => option.value)

  return selected_items.map(item => ({
    id: item.id,
    tags: [...new Set([
      ...common_tag_ids,
      ...private_tag_ids.filter(tag_id => item.tags.includes(tag_id)),
    ])],
  }))
}
