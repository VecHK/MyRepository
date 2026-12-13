import { beforeAll, test, vi } from 'vitest'

import type { Item } from '../../src/server/core/Item'

type FrontCoverModule = typeof import('../../src/web/views/Bookshelf/useBookFrontCover')

let front_cover: FrontCoverModule

beforeAll(async () => {
  vi.stubGlobal('window', {})
  front_cover = await import('../../src/web/views/Bookshelf/useBookFrontCover')
})

function itemWithTexture(value: unknown): Item {
  return {
    id: 1,
    title: 'book',
    attributes: {
      page_direction: 'rtl',
      book_texture: value,
    },
    cover: 'original-cover.jpg',
    cover_width: 400,
    cover_height: 600,
    original: 'page.jpg',
    tags: [],
    parent: null,
    release_date: null,
    create_date: new Date(),
    update_date: new Date(),
  } as Item
}

const v2 = {
  version: 2,
  mode: 'complete',
  sources: [{
    file_id: 'source.jpg',
    width: 1200,
    height: 800,
    crop: { x: 0, y: 0, width: 1, height: 1 },
  }],
  crop: { center_x: 0.5, spine_width: 0.06, face_width: 0.22 },
  assets: {
    faces: {
      left: { file_id: 'left.avif', width: 900, height: 1440 },
      spine: { file_id: 'spine.avif', width: 100, height: 1440 },
      right: { file_id: 'right.avif', width: 900, height: 1440 },
    },
    thumbs: {
      left: { file_id: 'left-thumb.avif', width: 480, height: 768 },
      right: { file_id: 'right-thumb.avif', width: 480, height: 768 },
    },
  },
}

test('v2 textures use the direction-aware precomputed thumbnail immediately', () => {
  const rtl = front_cover.getInitialBookFrontCoverState(itemWithTexture(v2), 'rtl')
  expect(rtl.pending).toBe(false)
  expect(rtl.url).toContain('left-thumb.avif')

  const ltr = front_cover.getInitialBookFrontCoverState(itemWithTexture(v2), 'ltr')
  expect(ltr.url).toContain('right-thumb.avif')
  expect(front_cover.shouldUseFallbackCover(rtl)).toBe(false)
})

test('legacy textures fall back to the ordinary cover until migrated', () => {
  const state = front_cover.getInitialBookFrontCoverState(itemWithTexture({
    version: 1,
    mode: 'no-spine',
    front_file_id: 'front.jpg',
    back_file_id: null,
    image_width: 600,
    image_height: 800,
  }), 'rtl')
  expect(state).toEqual({ url: null, pending: false })
  expect(front_cover.shouldUseFallbackCover(state)).toBe(true)
})

test('items without texture use the ordinary cover immediately', () => {
  const state = front_cover.getInitialBookFrontCoverState({
    ...itemWithTexture({}),
    attributes: {},
  }, 'ltr')
  expect(state).toEqual({ url: null, pending: false })
  expect(front_cover.shouldUseFallbackCover(state)).toBe(true)
})
