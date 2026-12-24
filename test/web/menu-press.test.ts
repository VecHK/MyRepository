import {
  MENU_PRESS_DRAG_DELAY_MS,
  isMenuDragGesture,
  menuReleaseAction,
} from '../../src/web/utils/menu-press'

test('a short press without movement stays a click', () => {
  expect(isMenuDragGesture(1000, false, 1000)).toBe(false)
  expect(isMenuDragGesture(1000, false, 1000 + MENU_PRESS_DRAG_DELAY_MS - 1)).toBe(false)
})

test('holding or moving turns a press into a drag gesture', () => {
  expect(isMenuDragGesture(1000, false, 1000 + MENU_PRESS_DRAG_DELAY_MS)).toBe(true)
  expect(isMenuDragGesture(1000, true, 1050)).toBe(true)
})

test('pressing the trigger and releasing on an option chooses the release target', () => {
  expect(menuReleaseAction(null, 'sfw', false, true)).toBe('click')
  expect(menuReleaseAction('sfw', 'off', true, true)).toBe('click')
  expect(menuReleaseAction('off', 'off', true, false)).toBe('keep')
})

test('a quick trigger click opens the menu, a second click or a drag out dismisses it', () => {
  expect(menuReleaseAction(null, null, false, false)).toBe('keep')
  expect(menuReleaseAction(null, null, true, false)).toBe('dismiss')
  expect(menuReleaseAction(null, null, false, true)).toBe('dismiss')
  expect(menuReleaseAction('nsfw', null, true, true)).toBe('dismiss')
})
