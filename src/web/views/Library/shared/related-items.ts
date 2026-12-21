import { item_tag_ids } from '../../../../shared/item'
import type { Item } from '../../../../shared/item'
import type { FilterGroup } from '../../../../shared/filter'
import type { TagID } from '../../../../shared/tag'

export type RelatedItemGroup = {
  tag_id: TagID
  items: Item[]
}

export function getItemRelatedTagIds(
  item_tags: ReadonlyArray<TagID>,
  related_tag_ids: ReadonlySet<TagID>,
): TagID[] {
  return item_tags.filter(tag_id => related_tag_ids.has(tag_id))
}

export function hasRelatedTag(
  item_tags: ReadonlyArray<TagID>,
  related_tag_ids: ReadonlySet<TagID>,
): boolean {
  return item_tags.some(tag_id => related_tag_ids.has(tag_id))
}

export function buildRelatedItemsFilterGroups(
  related_tag_ids: ReadonlyArray<TagID>,
): FilterGroup[] {
  if (related_tag_ids.length === 0) {
    return []
  }

  return [{
    invert: false,
    logic: 'or',
    rules: related_tag_ids.map(tag_id => ({
      name: 'has_tag',
      input: tag_id,
      logic: 'or',
      invert: false,
    })),
  }]
}

export function groupRelatedItemsByTag(
  items: ReadonlyArray<Item>,
  related_tag_ids: ReadonlyArray<TagID>,
): RelatedItemGroup[] {
  return related_tag_ids.map(tag_id => ({
    tag_id,
    items: items.filter(item => item_tag_ids(item).includes(tag_id)),
  }))
}
