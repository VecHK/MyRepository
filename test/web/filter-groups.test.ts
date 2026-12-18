import { tagID } from '../../src/server/core/Tag'
import {
  buildServerFilterGroups,
  getTagFilterSettings,
  parseAttributeMatcher,
  parseChildCountValue,
  type ClientFilterRule,
  type ClientFilterValueTable,
  type TagFilterOperator,
  type TagFilterQuantifier,
} from '../../src/web/views/ListingBar/filter-data'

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
