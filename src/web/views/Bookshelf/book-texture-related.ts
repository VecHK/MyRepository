import type { FilterGroup } from '../../../shared/filter'
import type { TagID } from '../../../shared/tag'

export const RELATED_TAG_PREFIX = 'sys/related/'
export const RELATED_TAG_PATTERN = /^sys\/related\/[^/]+$/

export function isRelatedTagName(name: string): boolean {
  return RELATED_TAG_PATTERN.test(name)
}

export function buildRelatedMangaFilter(tag_id: TagID): FilterGroup {
  return {
    invert: false,
    logic: 'and',
    rules: [{
      name: 'has_tag',
      input: tag_id,
      logic: 'and',
      invert: false,
    }, {
      name: 'has_children',
      input: null,
      logic: 'and',
      invert: false,
    }],
  }
}
