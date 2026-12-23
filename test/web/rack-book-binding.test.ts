import { itemID, type Item, type TagID } from '../../src/shared/item'
import { makeBlob, makeCover, makeItemView } from './item-view-fixtures'
import {
  getBookBinding,
  getBookCoverSize,
  getBookDirection,
  getBookPageCount,
  getBookStapleCount,
  getBookThickness,
  hasBookType,
  isBookBindingEligible,
  isBookLandscape,
  SPINE_BINDING_MIN_PAGES,
} from '../../src/web/views/Bookshelf/book-binding'

function makeItem({
  pages = 0,
  tags = [],
  attributes = {},
  cover_width = 0,
  cover_height = 0,
}: {
  pages?: number
  tags?: number[]
  attributes?: Record<string, unknown>
  cover_width?: number
  cover_height?: number
} = {}): Item {
  return makeItemView({
    id: itemID(1),
    title: 'test',
    children: Array.from({ length: pages }, (_, index) => itemID(index + 1)),
    tags: tags as TagID[],
    attributes: attributes as Item['attributes'],
    cover: cover_width > 0 && cover_height > 0
      ? makeCover(1, cover_width, cover_height)
      : null,
  })
}

function makeTexture(mode: 'no-spine' | 'complete' | 'spine-no-back') {
  if (mode === 'no-spine') {
    return JSON.stringify({
      version: 1,
      mode,
      front_file_id: 'front.jpg',
      back_file_id: null,
      image_width: 600,
      image_height: 900,
    })
  }
  return JSON.stringify({
    version: 1,
    mode,
    composite_file_id: 'cover.jpg',
    source_file_ids: ['cover.jpg'],
    center_x: 0.5,
    spine_width: 0.08,
    face_width: 0.42,
    image_width: 1200,
    image_height: 900,
  })
}

function makeV2NoSpineOrCustom(mode: 'no-spine' | 'custom-spine') {
  return {
    version: 2,
    mode,
    sources: [{
      file_id: 'front-src.jpg',
      width: 600,
      height: 900,
      crop: { x: 0, y: 0, width: 1, height: 1 },
    }],
    assets: {
      kind: 'single',
      faces: {
        front: { file_id: 'front.avif', width: 960, height: 1440 },
      },
      thumbs: {
        front: { file_id: 'thumb.avif', width: 480, height: 720 },
      },
    },
    ...(mode === 'custom-spine'
      ? {
          spine_design: {
            thickness: 40,
            background: '#ffffff',
            layers: [],
          },
        }
      : {}),
  }
}

test('cover dimensions and landscape detection use the displayed cover', () => {
  expect(getBookCoverSize(makeItem({
    cover_width: 300,
    cover_height: 422,
  }))).toEqual({ width: 300, height: 422 })
  expect(isBookLandscape(makeItem({
    cover_width: 600,
    cover_height: 400,
  }))).toBe(true)
  expect(isBookLandscape(makeItem({
    cover_width: 400,
    cover_height: 600,
  }))).toBe(false)
  expect(isBookLandscape(makeItem({
    cover_width: 400,
    cover_height: 400,
  }))).toBe(false)
  expect(isBookLandscape(makeItem())).toBe(false)

  const landscape_thumb = JSON.stringify({
    version: 2,
    mode: 'no-spine',
    sources: [{
      file_id: 'source.jpg',
      width: 1000,
      height: 800,
      crop: { x: 0, y: 0, width: 1, height: 1 },
    }],
    assets: {
      kind: 'single',
      faces: {
        front: { file_id: 'front.avif', width: 1200, height: 1600 },
      },
      thumbs: {
        front: { file_id: 'thumb.avif', width: 300, height: 400 },
      },
    },
  })
  const item = makeItem({
    cover_width: 800,
    cover_height: 300,
    attributes: { book_texture: landscape_thumb },
  })
  expect(getBookCoverSize(item)).toEqual({ width: 300, height: 400 })
  expect(isBookLandscape(item)).toBe(false)
})

test('getBookPageCount reads the children array', () => {
  expect(getBookPageCount(makeItem({ pages: 0 }))).toBe(0)
  expect(getBookPageCount(makeItem({ pages: 1 }))).toBe(1)
  expect(getBookPageCount(makeItem({ pages: 16 }))).toBe(16)
  expect(getBookPageCount(makeItemView({
    role: 'image',
    kind: null,
    blob_id: 'single-file.jpg',
    blob: makeBlob('single-file.jpg'),
  }))).toBe(0)
})

test('saddle-stitch only applies when pages < 64 and texture is missing or mode=no-spine', () => {
  expect(getBookBinding(makeItem({ pages: 1 }))).toBe('no-spine')
  expect(getBookBinding(makeItem({ pages: SPINE_BINDING_MIN_PAGES - 1 }))).toBe('no-spine')
  expect(getBookBinding(makeItem({
    pages: 12,
    attributes: { book_texture: makeTexture('no-spine') },
  }))).toBe('no-spine')
  expect(getBookBinding(makeItem({
    pages: SPINE_BINDING_MIN_PAGES - 1,
    attributes: { book_texture: makeV2NoSpineOrCustom('no-spine') },
  }))).toBe('no-spine')
  expect(getBookBinding(makeItem({
    pages: 12,
    attributes: { book_texture: 'not-valid-json' },
  }))).toBe('no-spine')
})

test('64+ pages or spine/custom-spine textures use plain spine binding', () => {
  expect(getBookBinding(makeItem({ pages: SPINE_BINDING_MIN_PAGES }))).toBe('spine')
  expect(getBookBinding(makeItem({ pages: 100 }))).toBe('spine')
  expect(getBookBinding(makeItem({
    pages: SPINE_BINDING_MIN_PAGES,
    attributes: { book_texture: makeV2NoSpineOrCustom('no-spine') },
  }))).toBe('spine')
  expect(getBookBinding(makeItem({
    pages: 100,
    attributes: { book_texture: makeTexture('no-spine') },
  }))).toBe('spine')
  expect(getBookBinding(makeItem({
    pages: 1,
    attributes: { book_texture: makeV2NoSpineOrCustom('custom-spine') },
  }))).toBe('spine')
  expect(getBookBinding(makeItem({
    pages: 1,
    attributes: { book_texture: makeTexture('complete') },
  }))).toBe('spine')
  expect(getBookBinding(makeItem({
    pages: 1,
    attributes: { book_texture: makeTexture('spine-no-back') },
  }))).toBe('spine')
})

test('binding thickness grows with page count and is clamped', () => {
  const thin_no_spine = getBookThickness(makeItem({ pages: 1 }), 'no-spine')
  const thick_no_spine = getBookThickness(makeItem({ pages: 100 }), 'no-spine')
  const thin_spine = getBookThickness(makeItem({ pages: 1 }), 'spine')
  const thick_spine = getBookThickness(makeItem({ pages: 1000 }), 'spine')

  expect(thin_no_spine).toBe(4)
  expect(thick_no_spine).toBe(8)
  expect(thin_spine).toBe(6)
  expect(thick_spine).toBe(18)
  expect(thick_spine).toBeGreaterThan(thin_spine)
})

test('book type check requires manga or doujinshi even when page_direction is present', () => {
  const type_names = new Map<TagID, string>([
    [1 as TagID, 'type/manga'],
    [2 as TagID, 'type/doujinshi'],
    [3 as TagID, 'type/imageset'],
    [4 as TagID, 'type/artistcg'],
  ])

  expect(hasBookType(makeItem({ tags: [1] }), type_names)).toBe(true)
  expect(hasBookType(makeItem({ tags: [2] }), type_names)).toBe(true)
  expect(hasBookType(makeItem({ tags: [3] }), type_names)).toBe(false)
  expect(hasBookType(makeItem({ tags: [4] }), type_names)).toBe(false)
  expect(hasBookType(makeItem({ tags: [1] }), null)).toBe(false)

  expect(getBookDirection(makeItem({
    tags: [1],
    attributes: { page_direction: 'ltr' },
  }), type_names)).toBe('ltr')
  expect(getBookDirection(makeItem({ tags: [1] }), type_names)).toBe('rtl')
  expect(getBookDirection(makeItem({ tags: [2] }), type_names)).toBe('rtl')
  expect(getBookDirection(makeItem({
    tags: [3],
    attributes: { page_direction: 'rtl' },
  }), type_names)).toBeNull()
  expect(getBookDirection(makeItem({
    tags: [],
    attributes: { page_direction: 'rtl' },
  }), type_names)).toBeNull()
  expect(getBookDirection(makeItem({ tags: [1] }), null)).toBeNull()
})

test('invalid direction value falls back to rtl for book types', () => {
  const type_names = new Map<TagID, string>([[1 as TagID, 'type/doujinshi']])
  const item = makeItem({
    tags: [1],
    attributes: { page_direction: 'vertical' },
  })
  expect(getBookDirection(item, type_names)).toBe('rtl')
})

test('only no-spine books with a known direction show two staples', () => {
  expect(getBookStapleCount('no-spine', 'rtl')).toBe(2)
  expect(getBookStapleCount('no-spine', 'ltr')).toBe(2)
  expect(getBookStapleCount('no-spine', null)).toBe(0)
  expect(getBookStapleCount('spine', 'rtl')).toBe(0)
  expect(getBookStapleCount('spine', 'ltr')).toBe(0)
})

test('only book items with children and book type are eligible for binding visuals', () => {
  const type_names = new Map<TagID, string>([
    [1 as TagID, 'type/manga'],
    [3 as TagID, 'type/imageset'],
  ])
  expect(isBookBindingEligible(makeItem({ pages: 0 }))).toBe(false)
  expect(isBookBindingEligible(makeItem({ pages: 1 }))).toBe(true)
  expect(isBookBindingEligible(makeItem({ pages: 1, tags: [1] }), type_names)).toBe(true)
  expect(isBookBindingEligible(makeItem({ pages: 1, tags: [3] }), type_names)).toBe(false)
  expect(isBookBindingEligible(makeItem({ pages: 1, tags: [1] }), null)).toBe(false)
  expect(isBookBindingEligible(makeItemView({
    role: 'image',
    kind: null,
    blob_id: 'single-file.jpg',
    blob: makeBlob('single-file.jpg'),
  }))).toBe(false)
})
