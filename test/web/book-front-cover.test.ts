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
      book_texture: JSON.stringify(value),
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

test('no-spine texture has an immediate front cover', () => {
  const state = front_cover.getInitialBookFrontCoverState(
    itemWithTexture({
      version: 1,
      mode: 'no-spine',
      front_file_id: 'front.jpg',
      back_file_id: 'back.jpg',
      image_width: 900,
      image_height: 1200,
    }),
    'rtl',
  )
  expect(state.pending).toBe(false)
  expect(state.url).toContain('front.jpg')
})

test('composite texture waits for the cropped front cover', () => {
  const state = front_cover.getInitialBookFrontCoverState(
    itemWithTexture({
      version: 1,
      mode: 'complete',
      composite_file_id: 'composite.jpg',
      source_file_ids: [],
      center_x: 0.5,
      spine_width: 0.06,
      face_width: 0.22,
      image_width: 1200,
      image_height: 800,
    }),
    'rtl',
  )
  expect(state).toEqual({ url: null, pending: true })
  expect(front_cover.shouldUseFallbackCover(state)).toBe(false)
})

test('items without texture use the ordinary cover immediately', () => {
  const item = {
    ...itemWithTexture({}),
    attributes: {},
  }
  const state = front_cover.getInitialBookFrontCoverState(item, 'ltr')
  expect(state).toEqual({ url: null, pending: false })
  expect(front_cover.shouldUseFallbackCover(state)).toBe(true)
})
