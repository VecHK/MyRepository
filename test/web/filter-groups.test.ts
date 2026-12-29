import { tagID } from '../../src/server/legacy/core/Tag'
import {
  DEFAULT_TAG_FILTER_MEANING,
  LEGACY_TAG_FILTER_MEANING,
  TAG_FILTER_MEANINGS,
  buildServerFilterGroups,
  getTagFilterMeaning,
  getTagFilterMeaningLabel,
  getTagFilterSettings,
  parseAttributeMatcher,
  parseChildCountValue,
  type ClientFilterRule,
  type ClientFilterValueTable,
  type TagFilterOperator,
  type TagFilterMeaning,
  type TagFilterQuantifier,
} from '../../src/web/views/ListingBar/filter-data'

test('title filters default to ignore_case and pass an explicit opt-out to the server', () => {
  const rule: ClientFilterRule = {
    id: 1,
    type: 'title',
    init_value: { input: 'MUj', logic: 'and', invert: false },
  }
  expect(buildServerFilterGroups({}, [rule])[0].rules).toEqual([
    { name: 'title', input: 'MUj', logic: 'and', invert: false, ignore_case: true },
  ])
  expect(buildServerFilterGroups({
    1: { input: 'MUj', logic: 'and', invert: false, ignore_case: false },
  }, [rule])[0].rules).toEqual([
    { name: 'title', input: 'MUj', logic: 'and', invert: false, ignore_case: false },
  ])
  expect(buildServerFilterGroups({
    1: { input: 'MUj', logic: 'and', invert: false, ignore_case: true },
  }, [rule])[0].rules).toEqual([
    { name: 'title', input: 'MUj', logic: 'and', invert: false, ignore_case: true },
  ])

  const full_text: ClientFilterRule = {
    id: 2,
    type: 'full_text',
    init_value: { input: 'MUj', logic: 'and', invert: false },
  }
  expect(buildServerFilterGroups({}, [full_text])[0].rules).toEqual([
    { name: 'full_text', input: 'MUj', logic: 'and', invert: false },
  ])
})

test('attribute comparisons preserve scalar types, numeric operators and legacy string equality', () => {
  const common = { logic: 'and', invert: false } as const
  const rules: ClientFilterRule[] = [
    { id: 1, type: 'attribute_equal', init_value: { ...common, input: { name: 'code', value: '002' } } },
    { id: 2, type: 'attribute_compare', init_value: {
      ...common, input: { name: 'score', target: { kind: 'number', value: '8.5' }, operator: '>=' },
    } },
    { id: 3, type: 'attribute_compare', init_value: {
      ...common, input: { name: 'flag', target: { kind: 'boolean', value: false }, operator: '=' },
    } },
    { id: 4, type: 'attribute_compare', init_value: {
      ...common, invert: true, input: { name: 'key', target: { kind: 'null' }, operator: '=' },
    } },
  ]
  expect(buildServerFilterGroups({}, rules)[0].rules).toEqual([
    { ...common, name: 'attribute_equal', input: { name: 'code', value: '002' } },
    { ...common, name: 'attribute_number_compare', input: { name: 'score', operator: '>=', value: 8.5 } },
    { ...common, name: 'attribute_equal', input: { name: 'flag', value: false } },
    { ...common, name: 'attribute_equal', input: { name: 'key', value: null }, invert: true },
  ])
})

test('custom timestamp bounds and the viewed shortcut share the same date predicate', () => {
  const start_date = '2026-12-24T00:00:00.000Z'
  const common = { logic: 'and', invert: false } as const
  const rules: ClientFilterRule[] = [
    { id: 1, type: 'attribute_compare', init_value: {
      ...common, input: { name: 'favorite_at', target: { kind: 'time', start_date, end_date: '' }, operator: '=' },
    } },
    { id: 2, type: 'date_range', init_value: {
      ...common, input: { field: 'viewed_at', start_date: '', end_date: '' },
    } },
  ]
  expect(buildServerFilterGroups({}, rules)[0].rules).toEqual([
    { ...common, name: 'attribute_date_range', input: { name: 'favorite_at', start_date, end_date: null } },
    { ...common, name: 'attribute_date_range', input: { name: 'viewed_at', start_date: null, end_date: null } },
  ])
})

test('buildServerFilterGroups maps date_range null bounds', () => {
  const rule: ClientFilterRule = {
    id: 1,
    type: 'date_range',
    init_value: {
      input: {
        field: 'update_date',
        start_date: '',
        end_date: '',
      },
      logic: 'and',
      invert: false,
    },
  }
  const value_table: ClientFilterValueTable = {
    1: {
      input: {
        field: 'update_date',
        start_date: '2026-12-01T00:00:00.000Z',
        end_date: '',
      },
      logic: 'and',
      invert: false,
    },
  }

  expect(buildServerFilterGroups(value_table, [rule])[0].rules[0])
    .toMatchObject({
      name: 'date_range',
      input: {
        field: 'update_date',
        start_date: '2026-12-01T00:00:00.000Z',
        end_date: null,
      },
    })
})

test('buildServerFilterGroups maps attribute_exists and skips empty names', () => {
  const rule: ClientFilterRule = {
    id: 1,
    type: 'attribute_exists',
    init_value: {
      input: '',
      logic: 'and',
      invert: false,
    },
  }

  expect(buildServerFilterGroups({}, [rule])[0].rules).toEqual([])
  expect(buildServerFilterGroups({
    1: { input: 'last_read_position', logic: 'and', invert: false },
  }, [rule])[0].rules[0]).toMatchObject({
    name: 'attribute_exists',
    input: 'last_read_position',
  })
})

test('kind filters trim values and empty-attributes filters map directly', () => {
  const kind_rule: ClientFilterRule = {
    id: 1,
    type: 'kind_equal',
    init_value: { input: '', logic: 'and', invert: false },
  }
  expect(buildServerFilterGroups({}, [kind_rule])[0].rules).toEqual([])
  expect(buildServerFilterGroups({
    1: { input: ' author ', logic: 'and', invert: true },
  }, [kind_rule])[0].rules).toEqual([
    { name: 'kind_equal', input: 'author', logic: 'and', invert: true },
  ])

  const empty_rule: ClientFilterRule = {
    id: 2,
    type: 'empty_attributes',
    init_value: { input: null, logic: 'and', invert: false },
  }
  expect(buildServerFilterGroups({
    2: { input: null, logic: 'and', invert: true },
  }, [empty_rule])[0].rules).toEqual([
    { name: 'empty_attributes', input: null, logic: 'and', invert: true },
  ])
})

const has_tag_rule: ClientFilterRule = {
  id: 1,
  type: 'has_tag',
  init_value: {
    input: [],
    logic: 'and',
    invert: false,
    quantifier: 'any',
    operator: 'is',
  },
}

function tag_option(id: number) {
  return {
    value: tagID(id),
    label: `tag/${id}`,
    color: '#36B37E',
  }
}

function build_tag_rules(
  quantifier: TagFilterQuantifier,
  operator: TagFilterOperator,
  input = [tag_option(9), tag_option(13)],
) {
  return buildServerFilterGroups({
    1: {
      input,
      logic: 'and',
      invert: false,
      quantifier,
      operator,
    },
  }, [has_tag_rule])[0].rules
}

test('buildServerFilterGroups maps tag quantifier and operator combinations', () => {
  const cases = [
    ['any', 'is', 'or', false],
    ['any', 'is_not', 'and', true],
    ['every', 'is', 'and', false],
    ['every', 'is_not', 'or', true],
    ['none', 'is', 'and', true],
    ['none', 'is_not', 'or', false],
  ] as const

  for (const [quantifier, operator, logic, invert] of cases) {
    expect(build_tag_rules(quantifier, operator)).toEqual([
      { name: 'has_tag', input: tagID(9), logic, invert },
      { name: 'has_tag', input: tagID(13), logic, invert },
    ])
  }
})

test('buildServerFilterGroups maps tag empty operators without a selection', () => {
  expect(build_tag_rules('any', 'is_empty', [])).toEqual([{
    name: 'empty_tag',
    input: null,
    logic: 'and',
    invert: false,
  }])
  expect(build_tag_rules('any', 'is_not_empty', [])).toEqual([{
    name: 'empty_tag',
    input: null,
    logic: 'and',
    invert: true,
  }])
  expect(build_tag_rules('any', 'is', [])).toEqual([])
})

test('getTagFilterSettings migrates legacy has_tag values', () => {
  const legacy = (logic: 'and' | 'or', invert: boolean) => ({
    input: [tag_option(9)],
    logic,
    invert,
  })

  expect(getTagFilterSettings(legacy('and', false))).toEqual({
    quantifier: 'every',
    operator: 'is',
  })
  expect(getTagFilterSettings(legacy('and', true))).toEqual({
    quantifier: 'none',
    operator: 'is',
  })
  expect(getTagFilterSettings(legacy('or', false))).toEqual({
    quantifier: 'any',
    operator: 'is',
  })
  expect(getTagFilterSettings(legacy('or', true))).toEqual({
    quantifier: 'every',
    operator: 'is_not',
  })
})


test('buildServerFilterGroups maps child_count operator and value', () => {
  const rule: ClientFilterRule = {
    id: 1,
    type: 'child_count',
    init_value: {
      input: { operator: '=', value: '' },
      logic: 'and',
      invert: false,
    },
  }

  expect(buildServerFilterGroups({}, [rule])[0].rules).toEqual([])
  expect(buildServerFilterGroups({
    1: {
      input: { operator: '>=', value: '2' },
      logic: 'and',
      invert: false,
    },
  }, [rule])[0].rules[0]).toMatchObject({
    name: 'child_count',
    input: { operator: '>=', value: 2 },
    logic: 'and',
    invert: false,
  })
  expect(buildServerFilterGroups({
    1: {
      input: { operator: '=', value: '-1' },
      logic: 'and',
      invert: false,
    },
  }, [rule])[0].rules).toEqual([])
  expect(buildServerFilterGroups({
    1: {
      input: { operator: '=', value: 'abc' },
      logic: 'and',
      invert: false,
    },
  }, [rule])[0].rules).toEqual([])
  expect(parseChildCountValue('0')).toBe(0)
  expect(parseChildCountValue('')).toBeNull()
})

test('attribute_object_match accepts recursive string, number, boolean and null values', () => {
  const rule: ClientFilterRule = {
    id: 2,
    type: 'attribute_object_match',
    init_value: {
      input: { attr_name: '', match: '' },
      logic: 'and',
      invert: false,
    },
  }
  const match = {
    foo: 9,
    label: 'foo',
    enabled: true,
    empty: null,
    stats: {
      reads: 120,
      tag: 'hot',
      disabled: false,
      score: { value: 4 },
    },
  }

  expect(parseAttributeMatcher(JSON.stringify(match))).toEqual(match)
  expect(buildServerFilterGroups({}, [rule])[0].rules).toEqual([])
  expect(buildServerFilterGroups({
    2: {
      input: { attr_name: 'name', match: JSON.stringify(match) },
      logic: 'and',
      invert: false,
    },
  }, [rule])[0].rules[0]).toMatchObject({
    name: 'attribute_object_match',
    input: { attr_name: 'name', match },
  })

  for (const invalid of [
    '',
    '{',
    '{}',
    '{"foo":[1]}',
    '{"stats":{}}',
    '{"foo":undefined}',
    '{"foo":null,"nested":{"bar":[]}}',
  ]) {
    expect(parseAttributeMatcher(invalid)).toBeNull()
    expect(buildServerFilterGroups({
      2: {
        input: { attr_name: 'name', match: invalid },
        logic: 'and',
        invert: false,
      },
    }, [rule])[0].rules).toEqual([])
  }

  expect(buildServerFilterGroups({
    2: {
      input: { attr_name: '', match: '{"foo":9}' },
      logic: 'and',
      invert: false,
    },
  }, [rule])[0].rules).toEqual([])
})

function meaning_rule(meaning: TagFilterMeaning): ClientFilterRule {
  return {
    id: 1,
    type: 'has_tag',
    init_value: { input: [], logic: 'and', invert: false, meaning },
  }
}

function build_meaning_rules(
  meaning: TagFilterMeaning,
  input = [tag_option(9), tag_option(13)],
) {
  return buildServerFilterGroups({
    1: { input, logic: 'and', invert: false, meaning },
  }, [meaning_rule(meaning)])[0].rules
}

test('tag filter meanings produce the six distinct conditions', () => {
  expect(TAG_FILTER_MEANINGS).toEqual([
    'no_tags',
    'has_any_tag',
    'all_selected',
    'none_selected',
    'exactly_one_selected',
    'any_selected',
  ])
  expect(DEFAULT_TAG_FILTER_MEANING).toBe('all_selected')
  expect(build_meaning_rules('no_tags')).toEqual([{
    name: 'empty_tag',
    input: null,
    logic: 'and',
    invert: false,
  }])
  expect(build_meaning_rules('has_any_tag')).toEqual([{
    name: 'empty_tag',
    input: null,
    logic: 'and',
    invert: true,
  }])

  const expected_modes = {
    all_selected: 'all',
    none_selected: 'none',
    exactly_one_selected: 'exactly_one',
    any_selected: 'any',
  } as const
  for (const [meaning, mode] of Object.entries(expected_modes)) {
    const rules = build_meaning_rules(meaning as TagFilterMeaning)
    expect(rules).toEqual([{
      name: 'tag_match_count',
      input: { tags: [tagID(9), tagID(13)], mode },
      logic: 'and',
      invert: false,
    }])
  }
})

test('new tag meanings need selected tags except the two global meanings', () => {
  for (const meaning of [
    'all_selected',
    'none_selected',
    'exactly_one_selected',
    'any_selected',
  ] as const) {
    expect(build_meaning_rules(meaning, [])).toEqual([])
  }
  expect(build_meaning_rules('no_tags', [])).toHaveLength(1)
  expect(build_meaning_rules('has_any_tag', [])).toHaveLength(1)
})

test('tag meaning labels use the selected tag names', () => {
  expect(TAG_FILTER_MEANINGS.map(meaning => (
    getTagFilterMeaningLabel(meaning, [tag_option(9), tag_option(13)])
  ))).toEqual([
    '无标签',
    '含有任意标签',
    '同时含有 tag/9、tag/13',
    '同时不含有 tag/9、tag/13',
    'tag/9、tag/13 当中有且只有一个',
    'tag/9、tag/13 当中任意一个',
  ])
})

test('tag meaning migration keeps old quantifier/operator filters intact', () => {
  const meaning_of = (partial: {
    quantifier?: TagFilterQuantifier
    operator?: TagFilterOperator
    logic?: 'and' | 'or'
    invert?: boolean
  }) => getTagFilterMeaning({
    input: [],
    logic: 'and',
    invert: false,
    ...partial,
  })

  expect(meaning_of({ quantifier: 'every', operator: 'is' })).toBe('all_selected')
  expect(meaning_of({ quantifier: 'any', operator: 'is' })).toBe('any_selected')
  expect(meaning_of({ quantifier: 'any', operator: 'is_not' })).toBe('none_selected')
  expect(meaning_of({ quantifier: 'none', operator: 'is' })).toBe('none_selected')
  expect(meaning_of({ quantifier: 'none', operator: 'is_not' })).toBe('any_selected')
  expect(meaning_of({ quantifier: 'any', operator: 'is_empty' })).toBe('no_tags')
  expect(meaning_of({ quantifier: 'any', operator: 'is_not_empty' })).toBe('has_any_tag')
  expect(meaning_of({ logic: 'and', invert: false })).toBe('all_selected')
  expect(meaning_of({ logic: 'or', invert: false })).toBe('any_selected')
  expect(meaning_of({ logic: 'and', invert: true })).toBe('none_selected')
  expect(meaning_of({ logic: 'or', invert: true }))
    .toBe(LEGACY_TAG_FILTER_MEANING)
  expect(meaning_of({ quantifier: 'every', operator: 'is_not' }))
    .toBe(LEGACY_TAG_FILTER_MEANING)
})

test('buildServerFilterGroups maps top_parent to the v3 has_children rules', () => {
  const rule: ClientFilterRule = {
    id: 1,
    type: 'top_parent',
    init_value: { input: null, logic: 'and', invert: false },
  }
  const groups = buildServerFilterGroups({}, [rule])
  expect(groups[0].rules.map(item => ({
    name: item.name,
    invert: item.invert,
  }))).toEqual([
    { name: 'has_children', invert: false },
    { name: 'is_child_item', invert: true },
  ])

  const inverted = buildServerFilterGroups({
    1: { input: null, logic: 'and', invert: true },
  }, [rule])
  expect(inverted[0].rules.map(item => ({
    name: item.name,
    invert: item.invert,
  }))).toEqual([
    { name: 'is_child_item', invert: false },
  ])
})
