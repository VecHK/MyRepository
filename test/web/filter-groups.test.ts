import {
  buildServerFilterGroups,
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
