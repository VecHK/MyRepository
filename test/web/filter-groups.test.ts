import {
  buildServerFilterGroups,
  parseAttributeMatcher,
  parseChildCountValue,
  type ClientFilterRule,
  type ClientFilterValueTable,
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
