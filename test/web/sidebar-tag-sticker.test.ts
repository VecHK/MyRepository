import type { Tag } from 'server/legacy/core/Tag'

import {
  getTagStickerTilt,
  getTagStickerTone,
} from '../../src/web/views/sidebar-tag-sticker'

function tag(id: number, attributes: Record<string, unknown> = {}): Pick<Tag, 'id' | 'attributes'> {
  return { id: id as Tag['id'], attributes }
}

test('declared quick tag colours select their matching sticker tone', () => {
  expect(getTagStickerTone(tag(7, { tag_color: 'red' }))).toBe('red')
  expect(getTagStickerTone(tag(12, { tag_color: 'blue' }))).toBe('blue')
  expect(getTagStickerTone(tag(8, { tag_color: 'gray' }))).toBe('gray')
})

test('an unset tag colour stays uncoloured instead of getting an arbitrary tone', () => {
  expect(getTagStickerTone(tag(3))).toBe('none')
  expect(getTagStickerTone(tag(3, { tag_color: 'unknown' }))).toBe('none')
})

test('tag tilts are deterministic', () => {
  expect(getTagStickerTilt(3)).toBe(getTagStickerTilt(3))
})
