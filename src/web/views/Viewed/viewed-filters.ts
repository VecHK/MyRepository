import type { FilterGroup, FilterRule } from '../../../shared/filter'
import { VIEWED_AT } from '../../../shared/attributes'
import type { HomeDateRange } from '../Home/home-date-range'
import { buildWantReadFilters } from '../Home/home-filters'
import type {
  HomeWantReadLevel,
  HomeWantReadType,
  HomeWantReadView,
} from '../Home/home-preferences'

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

export function buildViewedSpineTextureFilter(): FilterGroup {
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
  return {
    invert: false,
    logic: 'or',
    rules: spine_rules,
  }
}

export function buildViewedSpineFilters(range: HomeDateRange): FilterGroup[] {
  return [buildViewedBaseGroup(range), buildViewedSpineTextureFilter()]
}

export function buildViewedWantReadFilters(
  want_read_level: HomeWantReadLevel | null = null,
  want_read_type: HomeWantReadType = 'all',
  want_read_view: HomeWantReadView = 'front',
): FilterGroup[] {
  const groups = buildWantReadFilters(want_read_level, want_read_type)
  if (want_read_view === 'spine') {
    groups.push(buildViewedSpineTextureFilter())
  }
  return groups
}
