import type { ItemID, TagID } from '../../../shared/item'
import type { FilterGroup, FilterRule } from '../../../shared/filter'
import {
  LEGACY_REPOSITORY_QUERY_TAG_NAME,
  REPOSITORY_OPTIONS_TAG_NAME,
} from '../QueryViews/query-view-data'
import { IMPORT_OPTIONS_TAG_NAME } from '../Import/import-option-data'

export const RANK_VALUES = ['💘💘💘', '💘💘', '💘'] as const
export type RankValue = typeof RANK_VALUES[number]
export const DEFAULT_RANK: RankValue = '💘💘💘'

export type FrameQuery =
  | { kind: 'listing' }
  | { kind: 'document', item_id: ItemID }
  | { kind: 'rank', rank: RankValue }
  | { kind: 'home' }
  | { kind: 'viewed' }
  | { kind: 'tags', tag_id: TagID | null }
  | { kind: 'bulk_transform' }
  | { kind: 'import' }
  | { kind: 'blobs_clean' }
  | { kind: 'component_playground' }

export function isRankValue(value: unknown): value is RankValue {
  return (
    typeof value === 'string' &&
    (RANK_VALUES as ReadonlyArray<string>).includes(value)
  )
}

export function buildQueryViewExclusion(): FilterGroup {
  return {
    invert: false,
    logic: 'and',
    rules: [{
      input: REPOSITORY_OPTIONS_TAG_NAME,
      logic: 'and',
      invert: true,
      name: '__tagname_contains',
    }, {
      input: LEGACY_REPOSITORY_QUERY_TAG_NAME,
      logic: 'and',
      invert: true,
      name: '__tagname_contains',
    }, {
      input: IMPORT_OPTIONS_TAG_NAME,
      logic: 'and',
      invert: true,
      name: '__tagname_contains',
    }],
  }
}

export function buildRankAuthorFilters(
  author_tag_id: TagID,
  rank: RankValue,
): FilterGroup[] {
  return [{
    invert: false,
    logic: 'and',
    rules: [{
      input: 'author',
      logic: 'and',
      invert: false,
      name: 'kind_equal',
    }, {
      input: author_tag_id,
      logic: 'and',
      invert: false,
      name: 'has_tag',
    }, {
      input: { name: 'rank', value: rank },
      logic: 'and',
      invert: false,
      name: 'attribute_equal',
    }],
  }, buildQueryViewExclusion()]
}

export function buildRankedMangaFilters(
  ranked_author_titles: string[],
): FilterGroup[] {
  return [{
    invert: false,
    logic: 'and',
    rules: [{
      input: 'Viewed',
      logic: 'and',
      invert: true,
      name: '__tagname_contains',
    }, {
      input: 'type/manga',
      logic: 'and',
      invert: false,
      name: '__tagname_contains',
    }, {
      // Rank 漫画查询只关心完整的漫画父项，让查询走 has_children 缓存
      input: null,
      logic: 'and',
      invert: false,
      name: 'has_children',
    }],
  }, {
    invert: false,
    logic: 'and',
    rules: [{
      input: 'must read',
      logic: 'or',
      invert: false,
      name: '__tagname_contains',
    }, {
      input: 'need read',
      logic: 'or',
      invert: false,
      name: '__tagname_contains',
    }],
  }, {
    invert: false,
    logic: 'and',
    rules: ranked_author_titles.map<FilterRule>(title => ({
      input: `author/${title}`,
      logic: 'or',
      invert: false,
      name: '__tagname_contains',
    })),
  }, buildQueryViewExclusion()]
}
