import { itemID, type Item } from '../../src/shared/item'
import { makeItemView } from './item-view-fixtures'
import {
  getCoverFlowActiveItem,
  getCoverFlowTagEditorItems,
  getSelectedRootItems,
} from '../../src/web/views/Library/selection'

function item(id: number, parent: number | null = null): Item {
  return makeItemView({
    id: itemID(id),
    title: `item ${id}`,
    parent_id: parent === null ? null : itemID(parent),
  })
}

test('two CoverFlow panes select independently and resolve the latest items for their own details', () => {
  const rows = [item(1), item(2), item(3)]
  const left = [itemID(2)]
  const right = [itemID(3)]
  expect(getCoverFlowActiveItem(rows, left)).toBe(rows[1])
  expect(getCoverFlowActiveItem(rows, right)).toBe(rows[2])
  const renamed = { ...rows[1], title: 'updated' }
  const next = [rows[0], renamed]
  expect(getCoverFlowActiveItem(next, left)).toBe(renamed)
  expect(getCoverFlowActiveItem(next, right)).toBe(rows[0])
  expect(getCoverFlowActiveItem([], right)).toBeNull()
})

test('selected parents replace selected descendants', () => {
  const items = [item(1), item(2, 1), item(3, 2), item(4)]

  expect(
    getSelectedRootItems(items, [itemID(1), itemID(2), itemID(3), itemID(4)]).map(i => i.id)
  ).toStrictEqual([itemID(1), itemID(4)])
})

test('selected children stay selected when their parent is not selected', () => {
  const items = [item(1), item(2, 1), item(3, 2)]

  expect(
    getSelectedRootItems(items, [itemID(2), itemID(3)]).map(i => i.id)
  ).toStrictEqual([itemID(2)])
})

test('coverflow tag editor falls back to the active item when nothing is selected', () => {
  const active = item(1)
  const selected = [item(2)]

  expect(getCoverFlowTagEditorItems([], active)).toEqual([active])
  expect(getCoverFlowTagEditorItems(selected, active)).toBe(selected)
})
