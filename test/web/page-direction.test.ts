import { itemID } from '../../src/server/core/Item'
import type { Item } from '../../src/server/core/Item'
import {
  PAGE_DIRECTION_ATTRIBUTE,
  getPageDirection,
  parsePageDirection,
  withPageDirection,
} from '../../src/web/utils/page-direction'

function item(attributes: Item['attributes']): Item {
  return {
    id: itemID(1),
    title: 'manga',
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

test('parses only rtl and ltr page directions', () => {
  expect(parsePageDirection('rtl')).toBe('rtl')
  expect(parsePageDirection('ltr')).toBe('ltr')
  expect(parsePageDirection('other')).toBe(null)
  expect(parsePageDirection(undefined)).toBe(null)
})

test('reads page direction from item attributes', () => {
  expect(getPageDirection(item({ [PAGE_DIRECTION_ATTRIBUTE]: 'rtl' }))).toBe('rtl')
  expect(getPageDirection(item({ [PAGE_DIRECTION_ATTRIBUTE]: 'ltr' }))).toBe('ltr')
  expect(getPageDirection(item({}))).toBe(null)
})

test('withPageDirection preserves other attributes', () => {
  expect(withPageDirection({ width: 100, height: 200 }, 'ltr')).toEqual({
    width: 100,
    height: 200,
    page_direction: 'ltr',
  })
})
