import { tagID } from '../../src/server/legacy/core/Tag'
import { buildTagManagerFilterGroups } from '../../src/web/views/TagManager/filter'
import {
  LEGACY_REPOSITORY_QUERY_TAG_NAME,
  REPOSITORY_OPTIONS_TAG_NAME,
} from '../../src/web/views/QueryViews/query-view-data'
import { IMPORT_OPTIONS_TAG_NAME } from '../../src/web/views/Import/import-option-data'

test('tag manager filters items by exact tag and excludes repository options and legacy query views', () => {
  const groups = buildTagManagerFilterGroups(tagID(12))

  expect(groups[0]).toEqual({
    invert: false,
    logic: 'and',
    rules: [{
      name: 'has_tag',
      input: tagID(12),
      logic: 'and',
      invert: false,
    }],
  })
  expect(groups[1]).toMatchObject({
    invert: false,
    logic: 'and',
    rules: [{
      name: '__tagname_contains',
      input: REPOSITORY_OPTIONS_TAG_NAME,
      logic: 'and',
      invert: true,
    }, {
      name: '__tagname_contains',
      input: LEGACY_REPOSITORY_QUERY_TAG_NAME,
      logic: 'and',
      invert: true,
    }, {
      name: '__tagname_contains',
      input: IMPORT_OPTIONS_TAG_NAME,
      logic: 'and',
      invert: true,
    }],
  })
})
