import { tagID } from '../../src/server/legacy/core/Tag'
import {
  LEGACY_REPOSITORY_QUERY_TAG_NAME,
  REPOSITORY_OPTIONS_TAG_NAME,
} from '../../src/web/views/QueryViews/query-view-data'
import {
  DEFAULT_RANK,
  RANK_VALUES,
  buildRankAuthorFilters,
  buildRankedMangaFilters,
  isRankValue,
} from '../../src/web/views/RankQuery/query'

test('rank query values', () => {
  expect(RANK_VALUES).toEqual(['💘💘💘', '💘💘', '💘'])
  expect(DEFAULT_RANK).toBe('💘💘💘')
  expect(isRankValue('💘💘')).toBe(true)
  expect(isRankValue('💘')).toBe(true)
  expect(isRankValue('other')).toBe(false)
})

test('rank author filters use the selected exact rank', () => {
  const groups = buildRankAuthorFilters(tagID(12), '💘💘')
  const rules = groups[0].rules

  expect(rules[0]).toMatchObject({
    name: 'kind_equal',
    input: 'author',
  })
  expect(rules[1]).toMatchObject({
    name: 'has_tag',
    input: 12,
  })
  expect(rules[2]).toMatchObject({
    name: 'attribute_equal',
    input: { name: 'rank', value: '💘💘' },
  })
  expect(groups[1].rules[0]).toMatchObject({
    name: '__tagname_contains',
    input: REPOSITORY_OPTIONS_TAG_NAME,
    invert: true,
  })
  expect(groups[1].rules[1]).toMatchObject({
    name: '__tagname_contains',
    input: LEGACY_REPOSITORY_QUERY_TAG_NAME,
    invert: true,
  })
})

test('ranked manga filters include ranked author tags', () => {
  const groups = buildRankedMangaFilters(['作者甲', '作者乙'])
  expect(groups[0].rules[2]).toMatchObject({
    name: 'has_children',
    input: null,
  })
  const author_rules = groups[2].rules

  expect(author_rules).toHaveLength(2)
  expect(author_rules[0]).toMatchObject({
    name: '__tagname_contains',
    input: 'author/作者甲',
    logic: 'or',
  })
  expect(author_rules[1]).toMatchObject({
    name: '__tagname_contains',
    input: 'author/作者乙',
    logic: 'or',
  })
  expect(groups[3].rules[0]).toMatchObject({
    name: '__tagname_contains',
    input: REPOSITORY_OPTIONS_TAG_NAME,
    invert: true,
  })
  expect(groups[3].rules[1]).toMatchObject({
    name: '__tagname_contains',
    input: LEGACY_REPOSITORY_QUERY_TAG_NAME,
    invert: true,
  })
})

test('empty ranked authors leaves the author filter group unrestricted', () => {
  const groups = buildRankedMangaFilters([])
  expect(groups[2].rules).toEqual([])
})
