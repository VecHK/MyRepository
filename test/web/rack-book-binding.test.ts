import type { Item } from '../../src/server/core/Item'
import type { TagID } from '../../src/server/core/Tag'
import {
  getRackBookBinding,
  getRackBookCoverSize,
  getRackBookCurlCorner,
  getRackBookDirection,
  getRackBookPageCount,
  getRackBookStapleCount,
  getRackBookThickness,
  isRackBookLandscape,
  SPINE_BINDING_MIN_PAGES,
} from '../../src/web/views/Home/rack-book-binding'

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
  return {
    id: 1,
    title: 'test',
    original: Array.from({ length: pages }, (_, index) => index + 1),
    tags: tags as TagID[],
    attributes,
    cover_width,
    cover_height,
  } as unknown as Item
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

test('cover dimensions and landscape detection use the displayed cover', () => {
  expect(getRackBookCoverSize(makeItem({
    cover_width: 300,
    cover_height: 422,
  }))).toEqual({ width: 300, height: 422 })
  expect(isRackBookLandscape(makeItem({
    cover_width: 600,
    cover_height: 400,
  }))).toBe(true)
  expect(isRackBookLandscape(makeItem({
    cover_width: 400,
    cover_height: 600,
  }))).toBe(false)
  expect(isRackBookLandscape(makeItem({
    cover_width: 400,
    cover_height: 400,
  }))).toBe(false)
  expect(isRackBookLandscape(makeItem())).toBe(false)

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
  expect(getRackBookCoverSize(item)).toEqual({ width: 300, height: 400 })
  expect(isRackBookLandscape(item)).toBe(false)
})

test('getRackBookPageCount reads the original child array', () => {
  expect(getRackBookPageCount(makeItem({ pages: 0 }))).toBe(0)
  expect(getRackBookPageCount(makeItem({ pages: 1 }))).toBe(1)
  expect(getRackBookPageCount(makeItem({ pages: 16 }))).toBe(16)
  expect(getRackBookPageCount({
    ...makeItem(),
    original: 'single-file.jpg',
  } as unknown as Item)).toBe(0)
})

test('explicit book texture mode determines binding', () => {
  expect(getRackBookBinding(makeItem({
    pages: 100,
    attributes: { book_texture: makeTexture('no-spine') },
  }))).toBe('no-spine')
  expect(getRackBookBinding(makeItem({
    pages: 1,
    attributes: { book_texture: makeTexture('complete') },
  }))).toBe('spine')
  expect(getRackBookBinding(makeItem({
    pages: 1,
    attributes: { book_texture: makeTexture('spine-no-back') },
  }))).toBe('spine')
})

test('missing texture uses the page-count binding threshold', () => {
  expect(getRackBookBinding(makeItem({
    pages: SPINE_BINDING_MIN_PAGES,
  }))).toBe('no-spine')
  expect(getRackBookBinding(makeItem({
    pages: SPINE_BINDING_MIN_PAGES + 1,
  }))).toBe('spine')
})

test('binding thickness grows with page count and is clamped', () => {
  const thin_no_spine = getRackBookThickness(makeItem({ pages: 1 }), 'no-spine')
  const thick_no_spine = getRackBookThickness(makeItem({ pages: 100 }), 'no-spine')
  const thin_spine = getRackBookThickness(makeItem({ pages: 1 }), 'spine')
  const thick_spine = getRackBookThickness(makeItem({ pages: 1000 }), 'spine')

  expect(thin_no_spine).toBe(4)
  expect(thick_no_spine).toBe(8)
  expect(thin_spine).toBe(6)
  expect(thick_spine).toBe(18)
  expect(thick_spine).toBeGreaterThan(thin_spine)
})

test('explicit page direction wins over tags', () => {
  const type_names = new Map<TagID, string>([[1, 'type/manga']])
  const item = makeItem({
    tags: [1],
    attributes: { page_direction: 'ltr' },
  })
  expect(getRackBookDirection(item, type_names)).toBe('ltr')
})

test('missing direction falls back to manga and doujinshi tags', () => {
  const type_names = new Map<TagID, string>([
    [1, 'type/manga'],
    [2, 'type/doujinshi'],
    [3, 'type/imageset'],
  ])

  expect(getRackBookDirection(makeItem({ tags: [1] }), type_names)).toBe('rtl')
  expect(getRackBookDirection(makeItem({ tags: [2] }), type_names)).toBe('rtl')
  expect(getRackBookDirection(makeItem({ tags: [3] }), type_names)).toBeNull()
  expect(getRackBookDirection(makeItem({ tags: [] }), type_names)).toBeNull()
  expect(getRackBookDirection(makeItem({ tags: [1] }), null)).toBeNull()
})

test('invalid direction value also falls back to tags', () => {
  const type_names = new Map<TagID, string>([[1, 'type/doujinshi']])
  const item = makeItem({
    tags: [1],
    attributes: { page_direction: 'vertical' },
  })
  expect(getRackBookDirection(item, type_names)).toBe('rtl')
})

test('page curl corner follows reading direction', () => {
  expect(getRackBookCurlCorner('rtl')).toBe('top-left')
  expect(getRackBookCurlCorner('ltr')).toBe('top-right')
  expect(getRackBookCurlCorner(null)).toBeNull()
})

test('only no-spine books with a known direction show two staples', () => {
  expect(getRackBookStapleCount('no-spine', 'rtl')).toBe(2)
  expect(getRackBookStapleCount('no-spine', 'ltr')).toBe(2)
  expect(getRackBookStapleCount('no-spine', null)).toBe(0)
  expect(getRackBookStapleCount('spine', 'rtl')).toBe(0)
  expect(getRackBookStapleCount('spine', 'ltr')).toBe(0)
})
