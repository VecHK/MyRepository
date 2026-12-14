import type { Item } from '../../src/server/core/Item'
import {
  getHomeRackBookWidth,
  layoutHomeRackRows,
} from '../../src/web/views/Home/home-rack'

function makeItems(count: number): Item[] {
  return Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    cover: null,
    cover_width: 0,
    cover_height: 0,
    attributes: {},
  } as Item))
}

function makeSizedItem(id: number, width: number, height: number): Item {
  return {
    id,
    cover: `${id}.avif`,
    cover_width: width,
    cover_height: height,
    attributes: {},
  } as Item
}

test('layoutHomeRackRows handles empty and single item shelves', () => {
  expect(layoutHomeRackRows([])).toEqual({ top: [], bottom: [] })
  expect(layoutHomeRackRows(makeItems(1)).top.map(item => item.id))
    .toEqual([1])
  expect(layoutHomeRackRows(makeItems(1)).bottom).toEqual([])
})

test('layoutHomeRackRows alternates equal-width items', () => {
  expect(layoutHomeRackRows(makeItems(4)).top.map(item => item.id))
    .toEqual([1, 3])
  expect(layoutHomeRackRows(makeItems(4)).bottom.map(item => item.id))
    .toEqual([2, 4])

  const rows = layoutHomeRackRows(makeItems(5))
  expect(rows.top.map(item => item.id)).toEqual([1, 3, 5])
  expect(rows.bottom.map(item => item.id)).toEqual([2, 4])
  expect([...rows.top, ...rows.bottom].map(item => item.id).sort())
    .toEqual([1, 2, 3, 4, 5])
})

test('layoutHomeRackRows uses waterfall balancing by rendered width', () => {
  const items = [
    makeSizedItem(1, 600, 320),
    makeSizedItem(2, 300, 320),
    makeSizedItem(3, 300, 320),
    makeSizedItem(4, 300, 320),
    makeSizedItem(5, 300, 320),
  ]
  expect(getHomeRackBookWidth(items[0])).toBe(600)
  expect(getHomeRackBookWidth(items[1])).toBe(300)

  const rows = layoutHomeRackRows(items)
  expect(rows.top.map(item => item.id)).toEqual([1, 4])
  expect(rows.bottom.map(item => item.id)).toEqual([2, 3, 5])
})

test('layoutHomeRackRows avoids putting many items into one row when widths differ', () => {
  const items = [
    makeSizedItem(1, 300, 320),
    makeSizedItem(2, 600, 320),
    makeSizedItem(3, 300, 320),
    makeSizedItem(4, 300, 320),
    makeSizedItem(5, 300, 320),
    makeSizedItem(6, 300, 320),
  ]
  const rows = layoutHomeRackRows(items)
  const top_width = rows.top.reduce(
    (sum, item, index) => sum + getHomeRackBookWidth(item) + (index > 0 ? 18 : 0),
    0,
  )
  const bottom_width = rows.bottom.reduce(
    (sum, item, index) => sum + getHomeRackBookWidth(item) + (index > 0 ? 18 : 0),
    0,
  )
  expect(Math.abs(top_width - bottom_width)).toBeLessThan(600)
})
