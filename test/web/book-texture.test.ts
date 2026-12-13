import { itemID } from '../../src/server/core/Item'
import type { Item } from '../../src/server/core/Item'
import {
  BOOK_TEXTURE_ATTRIBUTE,
  getBookTexture,
  getMissingBackPlaceholderWidth,
  getTextureCropRects,
  parseBookTexture,
  serializeBookTexture,
  type BookTextureConfig,
} from '../../src/web/views/Bookshelf/book-texture'

function item(attributes: Item['attributes']): Item {
  return {
    id: itemID(1),
    title: 'book',
    tags: [],
    attributes,
    cover: null,
    original: null,
    cover_width: 0,
    cover_height: 0,
    parent: null,
    release_date: null,
    create_date: new Date(),
    update_date: new Date(),
  }
}

const complete: BookTextureConfig = {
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

test('parses book texture attributes', () => {
  const value = serializeBookTexture(complete)
  expect(parseBookTexture(value)).toEqual(complete)
  expect(getBookTexture(item({ [BOOK_TEXTURE_ATTRIBUTE]: value }))).toEqual(complete)
  expect(parseBookTexture('bad json')).toBe(null)
})

test('ignores legacy direction left in book texture config', () => {
  const legacy = { ...complete, direction: 'rtl' }
  expect(parseBookTexture(legacy)).toEqual(complete)
})

test('derives cuts for rtl and ltr', () => {
  const rtl = getTextureCropRects(complete, 'rtl')
  expect(rtl.front?.x).toBeCloseTo(82)
  expect(rtl.front?.width).toBeCloseTo(656)
  expect(rtl.spine?.x).toBeCloseTo(738)
  expect(rtl.back?.x).toBeCloseTo(902)

  const ltr = getTextureCropRects(complete, 'ltr')
  expect(ltr.front?.x).toBeCloseTo(902)
  expect(ltr.back?.x).toBeCloseTo(82)
})

test('spine-no-back has no back rect', () => {
  const rects = getTextureCropRects({
    ...complete,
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
