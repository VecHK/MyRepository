import { itemID } from '../../src/server/core/Item'
import type { Item } from '../../src/server/core/Item'
import {
  getCoverFlowTagEditorItems,
  getSelectedRootItems,
} from '../../src/web/views/Library/selection'

function item(id: number, parent: number | null = null): Item {
  return {
    id: itemID(id),
    title: `item ${id}`,
    tags: [],
    attributes: {},
    cover: null,
    original: null,
    cover_width: 0,
    cover_height: 0,
    parent: parent === null ? null : itemID(parent),
    release_date: null,
    create_date: new Date(),
    update_date: new Date(),
  }
}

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
