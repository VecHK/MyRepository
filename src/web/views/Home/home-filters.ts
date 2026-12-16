import type { FilterGroup } from 'server/core/ItemPool'
import type { TagID } from 'server/core/Tag'
import {
  RANK_VALUES,
  buildQueryViewExclusion,
} from '../RankQuery/query'
import type { HomeDateRange } from './home-date-range'
import type {
  HomeWantReadLevel,
  HomeWantReadSort,
  HomeWantReadType,
} from './home-preferences'

export const READED_REQUIRED_TAG_NAME = 'type/manga'
export const READED_EXCLUDED_ARCHIVED_TAG_NAME = 'archived'
export const HOME_DOUJINSHI_TAG_NAME = 'type/doujinshi'

export const HOME_WANT_READ_TAG_PREFIX = 'tbr/'
export const HOME_WANT_READ_TYPE_TAG_NAMES: Record<
  Exclude<HomeWantReadType, 'all'>,
  string
> = {
  manga: 'type/manga',
  doujinshi: 'type/doujinshi',
  artistcg: 'type/artistcg',
}

export const HOME_WANT_READ_SORT_VALUES: Record<
  HomeWantReadSort,
  { sort_by: 'update_date' | 'release_date' | 'create_date', desc: boolean }
> = {
  update_date_desc: { sort_by: 'update_date', desc: true },
  release_date_desc: { sort_by: 'release_date', desc: true },
  release_date_asc: { sort_by: 'release_date', desc: false },
  create_date_desc: { sort_by: 'create_date', desc: true },
}

export const HOME_WANT_READ_SORT_LABELS: Record<HomeWantReadSort, string> = {
  update_date_desc: '最近更新',
  release_date_desc: '最新发布',
  release_date_asc: '最早发布',
  create_date_desc: '最近创建',
}

export function buildReadedShelfFilters(
  range: HomeDateRange,
  readed_tag_id: TagID,
): FilterGroup[] {
  return [
    {
      invert: false,
      logic: 'and',
      rules: [{
        name: 'date_range',
        input: {
          field: 'update_date',
          start_date: range.start_date,
          end_date: range.end_date,
        },
        logic: 'and',
        invert: false,
      }, {
        name: 'has_tag',
        input: readed_tag_id,
        logic: 'and',
        invert: false,
      }, {
        name: '__tagname_equal',
        input: READED_REQUIRED_TAG_NAME,
        logic: 'and',
        invert: false,
      }, {
        name: '__tagname_contains',
        input: READED_EXCLUDED_ARCHIVED_TAG_NAME,
        logic: 'and',
        invert: true,
      }],
    },
    buildQueryViewExclusion(),
  ]
}

export function buildWantReadFilters(
  want_read_level: HomeWantReadLevel | null = null,
  want_read_type: HomeWantReadType = 'all',
): FilterGroup[] {
  const groups: FilterGroup[] = [
    {
      invert: false,
      logic: 'and',
      rules: [{
        name: '__tagname_contains' as const,
        input: HOME_WANT_READ_TAG_PREFIX,
        logic: 'and' as const,
        invert: false,
      }],
    },
  ]
  if (want_read_level !== null) {
    groups.push({
      invert: false,
      logic: 'and',
      rules: [{
        name: '__tagname_equal' as const,
        input: `${HOME_WANT_READ_TAG_PREFIX}${want_read_level}`,
        logic: 'and' as const,
        invert: false,
      }],
    })
  }
  if (want_read_type !== 'all') {
    groups.push({
      invert: false,
      logic: 'and',
      rules: [{
        name: '__tagname_equal' as const,
        input: HOME_WANT_READ_TYPE_TAG_NAMES[want_read_type],
        logic: 'and' as const,
        invert: false,
      }],
    })
  }
  groups.push(
    {
      invert: false,
      logic: 'and',
      rules: [{
        name: '__tagname_equal' as const,
        input: 'status/Viewed',
        logic: 'and' as const,
        invert: true,
      }],
    },
    buildQueryViewExclusion(),
  )
  return groups
}

export function buildFeaturedAuthorFilters(
  author_tag_id: TagID,
): FilterGroup[] {
  return [
    {
      invert: false,
      logic: 'and',
      rules: [{
        name: 'has_tag',
        input: author_tag_id,
        logic: 'and',
        invert: false,
      }],
    },
    {
      invert: false,
      logic: 'or',
      rules: RANK_VALUES.map(rank => ({
        name: 'attribute_equal' as const,
        input: { name: 'rank', value: rank },
        logic: 'or' as const,
        invert: false,
      })),
    },
    buildQueryViewExclusion(),
  ]
}


export function buildDoujinshiFilters(): FilterGroup[] {
  return [{
    invert: false,
    logic: 'and',
    rules: [{
      name: 'has_multi_original',
      input: null,
      logic: 'and',
      invert: false,
    }, {
      name: '__tagname_equal',
      input: HOME_DOUJINSHI_TAG_NAME,
      logic: 'and',
      invert: false,
    }],
  }]
}
