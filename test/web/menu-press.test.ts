import {
  MENU_PRESS_DRAG_DELAY_MS,
  isMenuDragGesture,
} from '../../src/web/utils/menu-press'

test('a short press without movement stays a click', () => {
  expect(isMenuDragGesture(1000, false, 1000)).toBe(false)
  expect(isMenuDragGesture(1000, false, 1000 + MENU_PRESS_DRAG_DELAY_MS - 1)).toBe(false)
})

test('holding or moving turns a press into a drag gesture', () => {
  expect(isMenuDragGesture(1000, false, 1000 + MENU_PRESS_DRAG_DELAY_MS)).toBe(true)
  expect(isMenuDragGesture(1000, true, 1050)).toBe(true)
})
