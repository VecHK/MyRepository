import type { FilterGroup } from 'server/core/ItemPool'
import type { TagID } from 'server/core/Tag'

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
