import type { Item } from './Item'
import { matchesTagMatchCount, type FilterGroup, type FilterRule } from './ItemPool'
import { getTagIdByName, searchTag, type TagPool } from './TagPool'

/**
 * 把客户端传来的虚拟标签名规则编译成当前请求可执行的谓词。
 * 结果包含闭包，只能在服务端本次请求内使用，不能传回客户端。
 */
export function compileFilterGroups(
  filter_groups: FilterGroup[],
  tag_pool: TagPool,
): FilterGroup[] {
  return filter_groups.map(group => ({
    ...group,
    rules: group.rules.map((rule): FilterRule => {
      if (rule.name === 'tag_match_count') {
        const selected_tags = new Set(rule.input.tags)
        return {
          ...rule,
          name: '__custom_predicate',
          input: (item: Item) => matchesTagMatchCount(
            item.tags,
            selected_tags,
            rule.input.mode,
          ),
        }
      }
      if (rule.name === '__tagname_contains') {
        const searched_tagids = rule.input.length === 0
          ? []
          : searchTag(tag_pool, rule.input, 0)
        return {
          ...rule,
          name: '__custom_predicate',
          input: (item: Item) => item.tags.some(
            tagid => searched_tagids.includes(tagid)
          ),
        }
      }
      if (rule.name === '__tagname_equal') {
        const tag_id = getTagIdByName(tag_pool, rule.input)
        return {
          ...rule,
          name: '__custom_predicate',
          input: (item: Item) => (
            tag_id !== undefined && item.tags.includes(tag_id)
          ),
        }
      }
      return rule
    }),
  }))
}
