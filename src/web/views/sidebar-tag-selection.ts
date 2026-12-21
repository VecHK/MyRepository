import { item_tag_ids } from '../../shared/item'
import type { ContentItemView, Item } from '../../shared/item'
import type { TagID } from '../../shared/tag'

export type TagSelectionOption = {
  value: TagID
  isCommon?: boolean
}

export function buildTagSelectionUpdate(
  selected_items: ReadonlyArray<Pick<ContentItemView, 'id' | 'tags'>>,
  selected_options: ReadonlyArray<TagSelectionOption>,
): Array<Pick<ContentItemView, 'id' | 'tags'>> {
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
      ...private_tag_ids.filter(tag_id => item_tag_ids(item).includes(tag_id)),
    ])],
  }))
}
