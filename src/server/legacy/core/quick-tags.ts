import { QUICK_TAG_SEARCH_PAGE_SIZE, sortQuickTags } from '../../../shared/quick-tags'
import type { Tag } from './Tag'
import type { TagPool } from './TagPool'

export const TAG_SEARCH_PAGE_SIZE = QUICK_TAG_SEARCH_PAGE_SIZE

export function getQuickTagList(tag_pool: TagPool): Tag[] {
  return sortQuickTags([...tag_pool.map.values()])
}

export function searchTagPage(
  tag_pool: TagPool,
  query: string,
  offset: number,
  limit: number,
): { tags: Tag[], has_more: boolean } {
  const needle = query.toLocaleLowerCase()
  const matched = [...tag_pool.map.values()]
    .filter(tag => tag.name.toLocaleLowerCase().includes(needle))
    .sort((a, b) => (
      a.name.localeCompare(b.name, 'zh-u-kn-true') || a.id - b.id
    ))
  const tags = matched.slice(offset, offset + limit)
  return {
    tags,
    has_more: offset + tags.length < matched.length,
  }
}
