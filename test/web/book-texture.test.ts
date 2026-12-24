import { itemID, type Item } from '../../src/shared/item'
import { makeItemView } from './item-view-fixtures'
import {
  BOOK_TEXTURE_ATTRIBUTE,
  collectBookTextureFileIds,
  getBookFaces,
  getBookFrontThumb,
  getBookTexture,
  getMissingBackPlaceholderWidth,
  getTextureCropRects,
  parseBookTexture,
  type BookTextureConfigV2,
  type CompleteBookTexture,
} from '../../src/web/views/Bookshelf/book-texture'

function item(attributes: Item['attributes']): Item {
  return makeItemView({
    id: itemID(1),
    title: 'book',
    attributes,
  })
}

const complete_v1: CompleteBookTexture = {
  version: 1,
  mode: 'complete',
  composite_file_id: '10.jpg' as any,
  source_file_ids: ['10.jpg' as any],
  center_x: 0.5,
  spine_width: 0.1,
  face_width: 0.4,
  image_width: 1640,
  image_height: 1200,
}

const complete_v2: BookTextureConfigV2 = {
  version: 2,
  mode: 'complete',
  sources: [{
    file_id: 'source.jpg' as any,
    width: 1640,
    height: 1200,
    crop: { x: 0, y: 0, width: 1, height: 1 },
  }],
  crop: { center_x: 0.5, spine_width: 0.1, face_width: 0.4 },
  assets: {
    faces: {
      left: { file_id: 'left.avif' as any, width: 900, height: 1440 },
      spine: { file_id: 'spine.avif' as any, width: 160, height: 1440 },
      right: { file_id: 'right.avif' as any, width: 900, height: 1440 },
    },
    thumbs: {
      left: { file_id: 'left-thumb.avif' as any, width: 480, height: 768 },
      right: { file_id: 'right-thumb.avif' as any, width: 480, height: 768 },
    },
  },
}

test('parses v1 string and object configs', () => {
  expect(parseBookTexture(JSON.stringify(complete_v1))).toEqual(complete_v1)
  expect(getBookTexture(item({
    [BOOK_TEXTURE_ATTRIBUTE]: complete_v1,
  }))).toEqual(complete_v1)
  expect(parseBookTexture('bad json')).toBe(null)
})

test('parses v2 object configs', () => {
  expect(parseBookTexture(complete_v2)).toEqual(complete_v2)
  expect(getBookTexture(item({
    [BOOK_TEXTURE_ATTRIBUTE]: complete_v2,
  }))).toEqual(complete_v2)
})

test('ignores legacy direction left in book texture config', () => {
  const legacy = { ...complete_v1, direction: 'rtl' }
  expect(parseBookTexture(legacy)).toEqual(complete_v1)
})

test('derives legacy cuts for rtl and ltr', () => {
  const rtl = getTextureCropRects(complete_v1, 'rtl')
  expect(rtl.front?.x).toBeCloseTo(82)
  expect(rtl.front?.width).toBeCloseTo(656)
  expect(rtl.spine?.x).toBeCloseTo(738)
  expect(rtl.back?.x).toBeCloseTo(902)

  const ltr = getTextureCropRects(complete_v1, 'ltr')
  expect(ltr.front?.x).toBeCloseTo(902)
  expect(ltr.back?.x).toBeCloseTo(82)
})

test('v2 complete faces swap with direction', () => {
  const rtl = getBookFaces(complete_v2, 'rtl')
  expect(rtl.front?.file_id).toBe('left.avif')
  expect(rtl.back?.file_id).toBe('right.avif')
  expect(getBookFrontThumb(complete_v2, 'rtl').file_id).toBe('left-thumb.avif')

  const ltr = getBookFaces(complete_v2, 'ltr')
  expect(ltr.front?.file_id).toBe('right.avif')
  expect(ltr.back?.file_id).toBe('left.avif')
  expect(getBookFrontThumb(complete_v2, 'ltr').file_id).toBe('right-thumb.avif')
})

test('spine-no-back has no back rect', () => {
  const rects = getTextureCropRects({
    ...complete_v1,
    mode: 'spine-no-back',
    back_missing: true,
  }, 'rtl')
  expect(rects.front).not.toBe(null)
  expect(rects.spine).not.toBe(null)
  expect(rects.back).toBe(null)
})

test('no-spine uses the full source image for each face', () => {
  const rects = getTextureCropRects({
    version: 1,
    mode: 'no-spine',
    front_file_id: '11.jpg' as any,
    back_file_id: '12.jpg' as any,
    image_width: 800,
    image_height: 1200,
  }, 'rtl')
  expect(rects.front).toEqual({ x: 0, y: 0, width: 800, height: 1200 })
  expect(rects.back).toEqual({ x: 0, y: 0, width: 800, height: 1200 })
  expect(rects.spine).toBe(null)
})

test('missing back placeholder width follows the front face ratio', () => {
  expect(getMissingBackPlaceholderWidth(1000, 0.42, 0.08)).toBe(724)
  expect(getMissingBackPlaceholderWidth(1000, 0.6, 0.08)).toBe(1500)
  expect(getMissingBackPlaceholderWidth(1000, 0, 0)).toBe(1)
})

test('v2 custom-spine single and spread resolve faces and thumbs without spine image', () => {
  const spread_custom: BookTextureConfigV2 = {
    version: 2,
    mode: 'custom-spine',
    spine_design: {
      thickness: 42,
      background: '#ffffff',
      layers: [],
    },
    sources: [complete_v2.sources[0], complete_v2.sources[0]],
    assets: {
      kind: 'spread',
      faces: {
        left: complete_v2.assets.faces.left,
        right: complete_v2.assets.faces.right,
      },
      thumbs: {
        left: complete_v2.assets.thumbs.left,
        right: complete_v2.assets.thumbs.right,
      },
    },
  }
  expect(getBookFaces(spread_custom, 'rtl')).toEqual({
    front: complete_v2.assets.faces.left,
    back: complete_v2.assets.faces.right,
    spine: null,
  })
  expect(getBookFaces(spread_custom, 'ltr')).toEqual({
    front: complete_v2.assets.faces.right,
    back: complete_v2.assets.faces.left,
    spine: null,
  })
  expect(getBookFrontThumb(spread_custom, 'rtl').file_id).toBe('left-thumb.avif')
  expect(getBookFrontThumb(spread_custom, 'ltr').file_id).toBe('right-thumb.avif')
})

test('collects every v2 source and asset file id', () => {
  expect(new Set(collectBookTextureFileIds(complete_v2))).toEqual(new Set([
    'source.jpg',
    'left.avif',
    'spine.avif',
    'right.avif',
    'left-thumb.avif',
    'right-thumb.avif',
  ]))
})
