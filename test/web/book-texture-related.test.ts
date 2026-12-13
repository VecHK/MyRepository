import { tagID } from '../../src/server/core/Tag'
import {
  buildRelatedMangaFilter,
  isRelatedTagName,
} from '../../src/web/views/Bookshelf/book-texture-related'

test('recognizes only sys/related/<uuid> tags', () => {
  expect(isRelatedTagName('sys/related/01a26f7d-fb76-7678-8c35-8f9a4119c436')).toBe(true)
  expect(isRelatedTagName('sys/related/')).toBe(false)
  expect(isRelatedTagName('sys/related/uuid/name/prequel')).toBe(false)
  expect(isRelatedTagName('sys/rel/01a26f7d-fb76-7678-8c35-8f9a4119c436')).toBe(false)
  expect(isRelatedTagName('status/Viewed')).toBe(false)
})

test('related filter requires the relation tag and a multi-original item', () => {
  expect(buildRelatedMangaFilter(tagID(13))).toEqual({
    invert: false,
    logic: 'and',
    rules: [{
      name: 'has_tag',
      input: 13,
      logic: 'and',
      invert: false,
    }, {
      name: 'has_multi_original',
      input: null,
      logic: 'and',
      invert: false,
    }],
  })
})
