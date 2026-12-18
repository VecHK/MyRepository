import { itemID, parseRawItem } from '../../src/server/core/Item'
import { tagID } from '../../src/server/core/Tag'
import {
  COVER_SHOWER_LAYOUTS,
  getCoverflowGalleryChildIds,
  resolveCoverShower,
} from '../../src/web/views/Library/cover-shower/selection'
import type { LibraryTagInfo } from '../../src/web/views/Library/shared/useLibraryTagInfo'
import { initPlainRawItem } from '../server/common'

const type_names = new Map([
  [tagID(1), 'type/manga'],
  [tagID(2), 'type/doujinshi'],
  [tagID(3), 'type/artistcg'],
  [tagID(4), 'type/cg'],
])
const media_names = new Map([
  [tagID(11), 'media/gallery'],
  [tagID(12), 'media/picture'],
])

const tag_info: LibraryTagInfo = {
  allowed_type_ids: new Set([tagID(1), tagID(2), tagID(3)]),
  type_names,
  media_names,
  related_tag_ids: new Set(),
  related_tag_names: new Map(),
}

function item_with_tags(tags: number[]) {
  return parseRawItem({
    ...initPlainRawItem(1),
    id: itemID(1),
    tags: tags.map(tagID),
  })
}

test('recognized type tags select the existing book cover shower', () => {
  expect(resolveCoverShower(item_with_tags([1]), tag_info, 'grid')).toBe('book')
  expect(resolveCoverShower(item_with_tags([2]), tag_info, 'list')).toBe('book')
  expect(resolveCoverShower(item_with_tags([3]), tag_info, 'grid')).toBe('book')
})

test('gallery and picture media tags select their preview modes without a type tag', () => {
  expect(resolveCoverShower(item_with_tags([11]), tag_info, 'grid')).toBe('gallery')
  expect(resolveCoverShower(item_with_tags([12]), tag_info, 'list')).toBe('picture')
})

test('a recognized type tag takes priority over a media tag', () => {
  expect(resolveCoverShower(item_with_tags([1, 11]), tag_info, 'grid')).toBe('book')
  expect(resolveCoverShower(item_with_tags([2, 12]), tag_info, 'list')).toBe('book')
})

test('unknown types and tagless items fall back to common', () => {
  expect(resolveCoverShower(item_with_tags([4]), tag_info, 'grid')).toBe('common')
  expect(resolveCoverShower(item_with_tags([]), tag_info, 'list')).toBe('common')
})

test('a shower that does not support the current layout falls back to common', () => {
  const items = item_with_tags([11])
  expect(resolveCoverShower(items, tag_info, 'list')).toBe('gallery')
  expect(resolveCoverShower(
    items,
    tag_info,
    'list',
    { ...COVER_SHOWER_LAYOUTS, gallery: ['grid'] },
  )).toBe('common')
  expect(resolveCoverShower(
    items,
    tag_info,
    'grid',
    { ...COVER_SHOWER_LAYOUTS, gallery: ['grid'] },
  )).toBe('gallery')
})

test('CoverFlow uses the larger book, stapled book, and gallery presentations', () => {
  expect(resolveCoverShower(item_with_tags([1]), tag_info, 'coverflow')).toBe('book3d')
  expect(resolveCoverShower(item_with_tags([2]), tag_info, 'coverflow')).toBe('book')
  expect(resolveCoverShower(item_with_tags([3]), tag_info, 'coverflow')).toBe('gallery')
  expect(resolveCoverShower(item_with_tags([11]), tag_info, 'coverflow')).toBe('gallery')
  expect(resolveCoverShower(item_with_tags([12]), tag_info, 'coverflow')).toBe('picture')
  expect(resolveCoverShower(item_with_tags([1, 11]), tag_info, 'coverflow')).toBe('book3d')
})

test('CoverFlow gallery previews keep at most the first nine child ids', () => {
  const item = parseRawItem({
    ...initPlainRawItem(1),
    original: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(itemID),
  })
  expect(getCoverflowGalleryChildIds(item)).toEqual(
    [1, 2, 3, 4, 5, 6, 7, 8, 9].map(itemID),
  )
  expect(getCoverflowGalleryChildIds(item_with_tags([]))).toEqual([])
})
