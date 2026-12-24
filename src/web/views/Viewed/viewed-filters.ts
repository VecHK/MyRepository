import type { FilterGroup, FilterRule } from '../../../shared/filter'
import { VIEWED_AT } from '../../../shared/attributes'
import type { HomeDateRange } from '../Home/home-date-range'

function buildViewedBaseGroup(range: HomeDateRange): FilterGroup {
  return {
    invert: false,
    logic: 'and',
    rules: [{
      name: 'attribute_date_range',
      input: { name: VIEWED_AT, ...range },
      logic: 'and',
      invert: false,
    }, {
      name: 'has_children',
      input: null,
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
    name: 'attribute_equal',
    input: { name: 'book_texture', value: null },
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
