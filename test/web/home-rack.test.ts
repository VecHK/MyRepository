import type { Item } from '../../src/server/core/Item'
import {
  getHomeRackBookGap,
  getHomeRackBookWidth,
  layoutHomeRackRows,
} from '../../src/web/views/Home/home-rack'
import type { HomeRackBookPlacement } from '../../src/web/views/Home/home-rack'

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

function rowWidth(placements: HomeRackBookPlacement[]): number {
  return placements.reduce(
    (sum, placement) => (
      sum + getHomeRackBookWidth(placement.item) + placement.margin_left
    ),
    0,
  )
}

test('layoutHomeRackRows handles empty and single item shelves', () => {
  expect(layoutHomeRackRows([])).toEqual({ top: [], bottom: [] })
  const single = layoutHomeRackRows(makeItems(1))
  expect(single.top.map(placement => placement.item.id)).toEqual([1])
  expect(single.top[0].margin_left).toBe(0)
  expect(single.bottom).toEqual([])
})

test('layoutHomeRackRows is deterministic and keeps every item exactly once', () => {
  const items = makeItems(40)
  const first = layoutHomeRackRows(items)
  const second = layoutHomeRackRows(items)
  expect(second).toEqual(first)

  const ids = [...first.top, ...first.bottom]
    .map(placement => placement.item.id)
    .sort((a, b) => a - b)
  expect(ids).toEqual(items.map(item => item.id))
})

test('adjacent rack gaps are zero, 4-8px, or bounded overlaps', () => {
  const items = makeItems(40)
  const rows = layoutHomeRackRows(items)
  const all = [...rows.top, ...rows.bottom]
  const margins = all.map(placement => placement.margin_left)
  const widths = new Map(items.map(item => [item.id, getHomeRackBookWidth(item)]))

  expect(margins.some(margin => margin === 0)).toBe(true)
  expect(margins.some(margin => margin > 0)).toBe(true)
  expect(margins.some(margin => margin < 0)).toBe(true)
  expect(Math.min(...margins.filter(margin => margin > 0))).toBeGreaterThanOrEqual(4)
  expect(Math.max(...margins.filter(margin => margin > 0))).toBeLessThanOrEqual(8)

  for (const placements of [rows.top, rows.bottom]) {
    expect(placements[0].margin_left).toBe(0)
    for (let index = 1; index < placements.length; index += 1) {
      const previous = placements[index - 1]
      const current = placements[index]
      if (current.margin_left >= 0) {
        continue
      }
      const min_width = Math.min(
        widths.get(previous.item.id) ?? 0,
        widths.get(current.item.id) ?? 0,
      )
      expect(-current.margin_left).toBeLessThanOrEqual(
        Math.ceil(min_width * 0.22),
      )
    }
  }
})

test('overlapping racks mark a front item with stronger bend and layer order', () => {
  const rows = layoutHomeRackRows(makeItems(40))
  const all = [...rows.top, ...rows.bottom]

  for (const placements of [rows.top, rows.bottom]) {
    for (let index = 1; index < placements.length; index += 1) {
      const previous = placements[index - 1]
      const current = placements[index]
      if (current.margin_left >= 0) {
        continue
      }
      expect(previous.is_front_overlap || current.is_front_overlap).toBe(true)
    }
  }

  expect(all.some(placement => placement.is_front_overlap)).toBe(true)
  for (const placement of all) {
    expect(placement.z_index).toBeGreaterThan(0)
    if (placement.is_front_overlap) {
      expect(Math.abs(placement.rotate_y)).toBeGreaterThanOrEqual(3)
      expect(Math.abs(placement.rotate_z)).toBeGreaterThanOrEqual(0.8)
      expect(placement.scale).toBeGreaterThan(1)
    } else {
      expect(Math.abs(placement.rotate_y)).toBeLessThanOrEqual(1.5)
      expect(placement.scale).toBe(1)
    }
  }
})

test('layoutHomeRackRows balances rows including random spacing', () => {
  const rows = layoutHomeRackRows(makeItems(40))
  const max_width = Math.max(
    ...rows.top.concat(rows.bottom).map(placement => (
      getHomeRackBookWidth(placement.item)
    )),
  )
  expect(Math.abs(rowWidth(rows.top) - rowWidth(rows.bottom)))
    .toBeLessThanOrEqual(max_width)
})

test('layoutHomeRackRows still balances differently sized covers', () => {
  const items = [
    makeSizedItem(1, 300, 320),
    makeSizedItem(2, 600, 320),
    makeSizedItem(3, 300, 320),
    makeSizedItem(4, 300, 320),
    makeSizedItem(5, 300, 320),
    makeSizedItem(6, 300, 320),
  ]
  const rows = layoutHomeRackRows(items)
  expect([...rows.top, ...rows.bottom]).toHaveLength(items.length)
  expect(Math.abs(rowWidth(rows.top) - rowWidth(rows.bottom)))
    .toBeLessThanOrEqual(600)
})

test('rack width and pair gap are deterministic and respect minimum width', () => {
  const first = makeSizedItem(1, 30, 320)
  const second = makeSizedItem(2, 300, 320)
  expect(getHomeRackBookWidth(first)).toBe(90)
  expect(getHomeRackBookGap(first, second))
    .toBe(getHomeRackBookGap(first, second))
})
