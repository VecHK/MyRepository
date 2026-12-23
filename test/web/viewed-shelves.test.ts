import {
  buildViewedMagazineFilters,
  buildViewedSpineFilters,
  VIEWED_TAG_NAME,
} from '../../src/web/views/Viewed/viewed-filters'

const range = {
  start_date: '2026-12-01T00:00:00.000Z',
  end_date: '2026-12-31T23:59:59.999Z',
}

test('viewed base filters use date range, children and status/Viewed', () => {
  expect(VIEWED_TAG_NAME).toBe('status/Viewed')
  const base = {
    invert: false,
    logic: 'and',
    rules: [{
      name: 'date_range',
      input: {
        field: 'update_date',
        ...range,
      },
      logic: 'and',
      invert: false,
    }, {
      name: 'has_children',
      input: null,
      logic: 'and',
      invert: false,
    }, {
      name: '__tagname_equal',
      input: 'status/Viewed',
      logic: 'and',
      invert: false,
    }],
  }
  expect(buildViewedMagazineFilters(range)[0]).toEqual(base)
  expect(buildViewedSpineFilters(range)[0]).toEqual(base)
})

test('viewed magazine filters match no-spine texture or missing texture', () => {
  const groups = buildViewedMagazineFilters(range)
  expect(groups[1]).toEqual({
    invert: false,
    logic: 'or',
    rules: [{
      name: 'attribute_object_match',
      input: {
        attr_name: 'book_texture',
        match: { mode: 'no-spine' },
      },
      logic: 'or',
      invert: false,
    }, {
      name: 'attribute_exists',
      input: 'book_texture',
      logic: 'or',
      invert: true,
    }],
  })
})

test('viewed spine filters match complete, spine-no-back, or custom-spine textures', () => {
  const groups = buildViewedSpineFilters(range)
  expect(groups[1]).toEqual({
    invert: false,
    logic: 'or',
    rules: [{
      name: 'attribute_object_match',
      input: {
        attr_name: 'book_texture',
        match: { mode: 'complete' },
      },
      logic: 'or',
      invert: false,
    }, {
      name: 'attribute_object_match',
      input: {
        attr_name: 'book_texture',
        match: { mode: 'spine-no-back' },
      },
      logic: 'or',
      invert: false,
    }, {
      name: 'attribute_object_match',
      input: {
        attr_name: 'book_texture',
        match: { mode: 'custom-spine' },
      },
      logic: 'or',
      invert: false,
    }],
  })
})

test('all period produces an unbounded date range filter', () => {
  const all_range = { start_date: null, end_date: null }
  const groups = buildViewedMagazineFilters(all_range)
  expect(groups[0].rules[0]).toEqual({
    name: 'date_range',
    input: {
      field: 'update_date',
      ...all_range,
    },
    logic: 'and',
    invert: false,
  })
})
