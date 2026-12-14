import type { Item } from '../../src/server/core/Item'
import { splitHomeRackRows } from '../../src/web/views/Home/home-rack'

function makeItems(count: number): Item[] {
  return Array.from({ length: count }, (_, index) => ({
    id: index + 1,
  } as Item))
}

test('splitHomeRackRows handles empty and single item shelves', () => {
  expect(splitHomeRackRows([])).toEqual({ top: [], bottom: [] })
  expect(splitHomeRackRows(makeItems(1)).top.map(item => item.id))
    .toEqual([1])
  expect(splitHomeRackRows(makeItems(1)).bottom).toEqual([])
})

test('splitHomeRackRows splits evenly and keeps item order', () => {
  expect(splitHomeRackRows(makeItems(4)).top.map(item => item.id))
    .toEqual([1, 2])
  expect(splitHomeRackRows(makeItems(4)).bottom.map(item => item.id))
    .toEqual([3, 4])
})

test('splitHomeRackRows puts the extra item in the top row', () => {
  const rows = splitHomeRackRows(makeItems(5))
  expect(rows.top.map(item => item.id)).toEqual([1, 2, 3])
  expect(rows.bottom.map(item => item.id)).toEqual([4, 5])

  const all_ids = [...rows.top, ...rows.bottom].map(item => item.id)
  expect(all_ids).toEqual([1, 2, 3, 4, 5])
  expect(new Set(all_ids).size).toBe(all_ids.length)
})
