import { constructTag } from '../../src/server/legacy/core/Tag'
import { createTagPool } from '../../src/server/legacy/core/TagPool'
import { getQuickTagList, searchTagPage } from '../../src/server/legacy/core/quick-tags'

test('searchTagPage returns sorted non-overlapping pages of at most 100 tags', () => {
  const pool = createTagPool(Array.from({ length: 205 }, (_, index) => constructTag(
    index + 1,
    { name: `tag/${String(index).padStart(3, '0')}`, attributes: {} },
  )))

  const first = searchTagPage(pool, '', 0, 100)
  const second = searchTagPage(pool, '', 100, 100)
  const third = searchTagPage(pool, '', 200, 100)

  expect(first.tags).toHaveLength(100)
  expect(first.has_more).toBe(true)
  expect(first.tags[0].name).toBe('tag/000')
  expect(second.tags).toHaveLength(100)
  expect(second.has_more).toBe(true)
  expect(third.tags).toHaveLength(5)
  expect(third.has_more).toBe(false)
  expect(new Set([
    ...first.tags,
    ...second.tags,
    ...third.tags,
  ].map(tag => tag.id)).size).toBe(205)
})

test('searchTagPage searches case-insensitively and supports empty results', () => {
  const pool = createTagPool([
    constructTag(1, { name: 'type/manga', attributes: {} }),
    constructTag(2, { name: 'type/ManGA-alt', attributes: {} }),
    constructTag(3, { name: 'type/doujinshi', attributes: {} }),
  ])

  expect(searchTagPage(pool, 'MANGA', 0, 100).tags.map(tag => tag.id).sort())
    .toEqual([1, 2])
  expect(searchTagPage(pool, 'MANGA', 0, 1)).toMatchObject({ has_more: true })
  expect(searchTagPage(pool, 'MANGA', 1, 1)).toMatchObject({ has_more: false })
  expect(searchTagPage(pool, 'does-not-exist', 0, 100)).toEqual({
    tags: [],
    has_more: false,
  })
})

test('getQuickTagList returns only ordered quick tags in order', () => {
  const pool = createTagPool([
    constructTag(1, { name: 'b', attributes: { quick_tag_order: 1 } }),
    constructTag(2, { name: 'a', attributes: { quick_tag_order: 1 } }),
    constructTag(3, { name: 'first', attributes: { quick_tag_order: 0, tag_color: 'blue' } }),
    constructTag(4, { name: 'normal', attributes: {} }),
    constructTag(5, { name: 'invalid', attributes: { quick_tag_order: '0' } }),
  ])

  expect(getQuickTagList(pool).map(tag => tag.id)).toEqual([3, 2, 1])
  expect(getQuickTagList(pool)[0].attributes.tag_color).toBe('blue')
})
