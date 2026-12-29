import { tagID } from '../../src/server/legacy/core/Tag'
import {
  HOME_DOUJINSHI_TAG_NAME,
  HOME_WANT_READ_TAG_PREFIX,
  buildDoujinshiFilters,
  buildFeaturedAuthorFilters,
  buildReadedShelfFilters,
  buildWantReadFilters,
} from '../../src/web/views/Home/home-filters'
import { RANK_VALUES } from '../../src/web/views/RankQuery/query'

const range = {
  start_date: '2026-12-01T00:00:00.000Z',
  end_date: '2026-12-31T23:59:59.999Z',
}

test('read shelf filters use the explicit viewed timestamp', () => {
  const groups = buildReadedShelfFilters(range)

  expect(groups[0].rules[0]).toMatchObject({
    name: 'attribute_date_range',
    input: {
      name: 'viewed_at',
      ...range,
    },
  })
  expect(groups[0].rules).toEqual(expect.arrayContaining([
    expect.objectContaining({
      name: '__tagname_equal',
      input: 'type/manga',
      logic: 'and',
      invert: false,
    }),
    expect.objectContaining({
      name: '__tagname_contains',
      input: 'archived',
      logic: 'and',
      invert: true,
    }),
  ]))
  expect(groups[0].rules.some(rule => rule.name === 'attribute_exists')).toBe(false)
  expect(groups[0].rules.some(rule => (
    rule.name === '__tagname_contains' && rule.input === 'reading'
  ))).toBe(false)
})

test('want-read filters use the tbr/* tag prefix', () => {
  const groups = buildWantReadFilters()
  expect(groups[0]).toEqual({
    invert: false,
    logic: 'and',
    rules: [{
      name: '__tagname_contains',
      input: HOME_WANT_READ_TAG_PREFIX,
      logic: 'and',
      invert: false,
    }],
  })
  expect(HOME_WANT_READ_TAG_PREFIX).toBe('tbr/')
})

test('want-read filters can be restricted to a tbr level', () => {
  const groups = buildWantReadFilters(20)
  expect(groups[1]).toEqual({
    invert: false,
    logic: 'and',
    rules: [{
      name: '__tagname_equal',
      input: 'tbr/20',
      logic: 'and',
      invert: false,
    }],
  })
  expect(groups[2]).toMatchObject({
    rules: [{ name: 'attribute_date_range', input: { name: 'viewed_at' }, invert: true }],
  })

  const all_levels = buildWantReadFilters()
  expect(all_levels).toHaveLength(3)
  expect(all_levels.some(group => group.rules.some(rule => (
    rule.name === '__tagname_equal' && rule.input.startsWith('tbr/')
  )))).toBe(false)
})

test('want-read filters exclude items with valid viewed_at timestamps', () => {
  const groups = buildWantReadFilters()
  expect(groups[1]).toMatchObject({
    logic: 'and',
    rules: [{
      name: 'attribute_date_range',
      input: { name: 'viewed_at', start_date: null, end_date: null },
      invert: true,
    }],
  })
})

test('want-read filters can be restricted by type', () => {
  for (const [type, tag_name] of [
    ['manga', 'type/manga'],
    ['doujinshi', 'type/doujinshi'],
    ['artistcg', 'type/artistcg'],
  ] as const) {
    const groups = buildWantReadFilters(null, type)
    expect(groups[1]).toEqual({
      invert: false,
      logic: 'and',
      rules: [{
        name: '__tagname_equal',
        input: tag_name,
        logic: 'and',
        invert: false,
      }],
    })
  }

  const unrestricted = buildWantReadFilters(null, 'all')
  expect(unrestricted.some(group => group.rules.some(rule => (
    rule.name === '__tagname_equal' &&
    rule.input.startsWith('type/')
  )))).toBe(false)
})

test('featured author filters include every rank', () => {
  const groups = buildFeaturedAuthorFilters(tagID(12))
  expect(groups[0].rules[0]).toMatchObject({
    name: 'kind_equal',
    input: 'author',
  })
  expect(groups[0].rules[1]).toMatchObject({
    name: 'has_tag',
    input: 12,
  })
  expect(groups[1].logic).toBe('or')
  expect(groups[1].rules.map(rule => (
    rule.name === 'attribute_equal' ? rule.input.value : null
  ))).toEqual([...RANK_VALUES])
})


test('doujinshi shelf filters require children and exact type/doujinshi', () => {
  const groups = buildDoujinshiFilters()
  expect(HOME_DOUJINSHI_TAG_NAME).toBe('type/doujinshi')
  expect(groups).toHaveLength(1)
  expect(groups[0]).toEqual({
    invert: false,
    logic: 'and',
    rules: [{
      name: 'has_children',
      input: null,
      logic: 'and',
      invert: false,
    }, {
      name: '__tagname_equal',
      input: 'type/doujinshi',
      logic: 'and',
      invert: false,
    }],
  })
})
