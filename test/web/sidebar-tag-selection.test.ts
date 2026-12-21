import type { Item } from '../../src/shared/item'
import type { TagID } from 'server/legacy/core/Tag'

import { buildTagSelectionUpdate } from '../../src/web/views/sidebar-tag-selection'

function item(id: number, tags: number[]): Pick<Item, 'id' | 'tags'> {
  return {
    id: id as Item['id'],
    tags: tags as TagID[],
  }
}

function option(value: number, isCommon: boolean) {
  return { value: value as TagID, isCommon }
}

test('common selections apply to every item while private tags stay on their owners', () => {
  const selected_items = [
    item(1, [1, 2]),
    item(2, [2, 3]),
  ]
  const options = [
    option(2, true),
    option(1, false),
    option(3, false),
    option(4, true),
  ]

  expect(buildTagSelectionUpdate(selected_items, options)).toEqual([
    { id: 1, tags: [2, 4, 1] },
    { id: 2, tags: [2, 4, 3] },
  ])
})

test('removing a private tag removes it without affecting the other item tags', () => {
  const selected_items = [
    item(1, [1, 2]),
    item(2, [2, 3]),
  ]

  expect(buildTagSelectionUpdate(selected_items, [option(2, true)])).toEqual([
    { id: 1, tags: [2] },
    { id: 2, tags: [2] },
  ])
})

test('clearing the selector clears tags from all selected items', () => {
  expect(buildTagSelectionUpdate([item(1, [1, 2]), item(2, [2, 3])], [])).toEqual([
    { id: 1, tags: [] },
    { id: 2, tags: [] },
  ])
})
