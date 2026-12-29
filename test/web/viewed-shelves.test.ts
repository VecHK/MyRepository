import {
  buildViewedMagazineFilters,
  buildViewedSpineFilters,
  buildViewedWantReadFilters,
} from '../../src/web/views/Viewed/viewed-filters'
import { buildWantReadFilters } from '../../src/web/views/Home/home-filters'

const range = {
  start_date: '2026-12-01T00:00:00.000Z',
  end_date: '2026-12-31T23:59:59.999Z',
}

test('viewed base filters use viewed_at and children', () => {
  const base = {
    invert: false,
    logic: 'and',
    rules: [{
      name: 'attribute_date_range',
      input: {
        name: 'viewed_at',
        ...range,
      },
      logic: 'and',
      invert: false,
    }, {
      name: 'has_children',
      input: null,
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
      name: 'attribute_equal',
      input: { name: 'book_texture', value: null },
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

test('want-read spine view adds the same book texture filter as the read spine shelf', () => {
  const front = buildViewedWantReadFilters(60, 'manga', 'front')
  expect(front).toEqual(buildWantReadFilters(60, 'manga'))
  expect(buildViewedWantReadFilters(60, 'manga', 'spine')).toEqual([
    ...front,
    buildViewedSpineFilters(range)[1],
  ])
})

test('all period produces an unbounded date range filter', () => {
  const all_range = { start_date: null, end_date: null }
  const groups = buildViewedMagazineFilters(all_range)
  expect(groups[0].rules[0]).toEqual({
    name: 'attribute_date_range',
    input: {
      name: 'viewed_at',
      ...all_range,
    },
    logic: 'and',
    invert: false,
  })
})
