import type { FilterGroup, FilterRule } from '../../../shared/filter'
import { BOOKSHELF_TAG_NAME } from '../Bookshelf/book-texture'
import type { HomeDateRange } from '../Home/home-date-range'

export const VIEWED_TAG_NAME = BOOKSHELF_TAG_NAME

function buildViewedBaseGroup(range: HomeDateRange): FilterGroup {
  return {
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
      name: 'has_children',
      input: null,
      logic: 'and',
      invert: false,
    }, {
      name: '__tagname_equal',
      input: VIEWED_TAG_NAME,
      logic: 'and',
      invert: false,
    }],
  }
}

export function buildViewedMagazineFilters(range: HomeDateRange): FilterGroup[] {
  const magazine_rules: FilterRule[] = [{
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
  }]
  return [buildViewedBaseGroup(range), {
    invert: false,
    logic: 'or',
    rules: magazine_rules,
  }]
}

export function buildViewedSpineFilters(range: HomeDateRange): FilterGroup[] {
  const spine_rules: FilterRule[] = [{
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
  }]
  return [buildViewedBaseGroup(range), {
    invert: false,
    logic: 'or',
    rules: spine_rules,
  }]
}
