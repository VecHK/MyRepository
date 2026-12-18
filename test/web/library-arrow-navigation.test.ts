import { findNextLibraryArrowItemIndex } from '../../src/web/views/Library/shared/useLibraryArrowNavigation'
import type { LibraryArrowRect } from '../../src/web/views/Library/shared/useLibraryArrowNavigation'

function rect(left: number, top: number, right: number, bottom: number): LibraryArrowRect {
  return { left, top, right, bottom }
}

const grid = [
  rect(0, 0, 100, 100),
  rect(110, 0, 210, 100),
  rect(220, 0, 320, 100),
  rect(0, 110, 100, 210),
  rect(110, 110, 210, 210),
  rect(220, 110, 320, 210),
]

test('arrow keys move to adjacent grid items in the current row or column', () => {
  expect(findNextLibraryArrowItemIndex(grid, 4, 'left')).toBe(3)
  expect(findNextLibraryArrowItemIndex(grid, 4, 'right')).toBe(5)
  expect(findNextLibraryArrowItemIndex(grid, 1, 'down')).toBe(4)
  expect(findNextLibraryArrowItemIndex(grid, 4, 'up')).toBe(1)
})

test('grid navigation stops at the edge instead of wrapping to another row', () => {
  expect(findNextLibraryArrowItemIndex(grid, 5, 'right')).toBeNull()
  expect(findNextLibraryArrowItemIndex(grid, 3, 'left')).toBeNull()
  expect(findNextLibraryArrowItemIndex(grid, 0, 'up')).toBeNull()
  expect(findNextLibraryArrowItemIndex(grid, 5, 'down')).toBeNull()
})

test('vertical navigation picks the item directly below in a column', () => {
  const skewed_column = [
    rect(0, 0, 80, 100),
    rect(0, 110, 80, 210),
    rect(200, 110, 280, 210),
  ]
  expect(findNextLibraryArrowItemIndex(skewed_column, 0, 'down')).toBe(1)
  expect(findNextLibraryArrowItemIndex(skewed_column, 1, 'up')).toBe(0)
})

test('vertical navigation falls back to the nearest item in the next row', () => {
  const staggered = [
    rect(0, 0, 80, 100),
    rect(300, 110, 380, 210),
  ]
  expect(findNextLibraryArrowItemIndex(staggered, 0, 'down')).toBe(1)
  expect(findNextLibraryArrowItemIndex(staggered, 1, 'up')).toBe(0)
})

test('list rows only respond vertically, while the first arrow starts at an end', () => {
  const list = [
    rect(0, 0, 300, 40),
    rect(0, 50, 300, 90),
    rect(0, 100, 300, 140),
  ]
  expect(findNextLibraryArrowItemIndex(list, 1, 'down')).toBe(2)
  expect(findNextLibraryArrowItemIndex(list, 1, 'up')).toBe(0)
  expect(findNextLibraryArrowItemIndex(list, 1, 'right')).toBeNull()
  expect(findNextLibraryArrowItemIndex(list, 1, 'left')).toBeNull()
  expect(findNextLibraryArrowItemIndex(list, null, 'down')).toBe(0)
  expect(findNextLibraryArrowItemIndex(list, null, 'up')).toBe(2)
})

test('an empty candidate list has no target', () => {
  expect(findNextLibraryArrowItemIndex([], null, 'right')).toBeNull()
})
