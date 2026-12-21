import { itemID, type Item } from '../../src/shared/item'
import {
  PAGE_DIRECTION_ATTRIBUTE,
  getPageDirection,
  parsePageDirection,
  withPageDirection,
} from '../../src/web/utils/page-direction'
import { makeItemView } from './item-view-fixtures'

function item(attributes: Item['attributes']): Item {
  return makeItemView({
    id: itemID(1),
    title: 'manga',
    attributes,
  })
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
