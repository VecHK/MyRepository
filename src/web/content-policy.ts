import type { FilterGroup } from '../shared/filter'
import type { TagID } from '../shared/tag'

export const CONTENT_POLICY_VALUES = ['nsfw', 'sfw', 'off'] as const
export type ContentPolicy = typeof CONTENT_POLICY_VALUES[number]

export const CONTENT_POLICY_LABELS: Record<ContentPolicy, string> = {
  nsfw: '🚨 NSFW',
  sfw: '🚧 SFW',
  off: '⏸️ Off',
}

export const CONTENT_POLICY_DESCRIPTIONS: Record<ContentPolicy, string> = {
  nsfw: '仅显示带有 nsfw 标签的项目。',
  sfw: '隐藏带有 nsfw 标签的项目。',
  off: '显示所有符合当前查询的项目。',
}

export const CONTENT_POLICY_TAG_NAME = 'nsfw'
export const CONTENT_POLICY_STORAGE_KEY = 'content-policy'
export const DEFAULT_CONTENT_POLICY: ContentPolicy = 'off'

function isContentPolicy(value: unknown): value is ContentPolicy {
  return (
    typeof value === 'string' &&
    (CONTENT_POLICY_VALUES as ReadonlyArray<string>).includes(value)
  )
}

export function parseContentPolicy(raw: string | null): ContentPolicy {
  return isContentPolicy(raw) ? raw : DEFAULT_CONTENT_POLICY
}

export function loadContentPolicy(
  storage: Pick<Storage, 'getItem'> = window.localStorage,
): ContentPolicy {
  try {
    return parseContentPolicy(storage.getItem(CONTENT_POLICY_STORAGE_KEY))
  } catch {
    return DEFAULT_CONTENT_POLICY
  }
}

export function saveContentPolicy(
  policy: ContentPolicy,
  storage: Pick<Storage, 'setItem'> = window.localStorage,
): void {
  try {
    storage.setItem(CONTENT_POLICY_STORAGE_KEY, policy)
  } catch {
    // localStorage 不可用时只保留当前会话状态
  }
}

export function buildContentPolicyFilter(
  policy: ContentPolicy,
  nsfw_tag_id: TagID | null,
): FilterGroup | null {
  if (policy === 'off' || nsfw_tag_id === null) {
    return null
  }
  return {
    invert: policy === 'sfw',
    logic: 'and',
    rules: [{
      name: 'has_tag',
      input: nsfw_tag_id,
      logic: 'and',
      invert: false,
    }],
  }
}

export function withContentPolicyFilter(
  filter_groups: FilterGroup[],
  content_filter: FilterGroup | null,
): FilterGroup[] {
  // Filter evaluation returns early for a matching OR group, so this AND
  // constraint must come first or later OR groups could bypass it.
  return content_filter === null
    ? [...filter_groups]
    : [content_filter, ...filter_groups]
}
