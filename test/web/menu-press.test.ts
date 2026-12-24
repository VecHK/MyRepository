import {
  MENU_PRESS_DRAG_DELAY_MS,
  MENU_PRESS_DRAG_MOVE_PX,
  finishMenuPress,
  isMenuDragGesture,
  menuReleaseAction,
  startMenuPress,
  trackMenuPress,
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

const down = { pointerId: 7, button: 0, clientX: 50, clientY: 80 }

test.each([0, 2])('button %i selects on release even if no pointermove was delivered', button => {
  const start = { ...down, button }
  const press = startMenuPress<string>(start, null, false)
  expect(finishMenuPress(press, { ...start, clientY: 120 }, 'open')).toBe('click')
})

test.each([0, 2])('button %i does not activate a menu that opened under the pointer', button => {
  const start = { ...down, button }
  const press = startMenuPress<string>(start, null, false)
  const release = { ...start, clientX: start.clientX + MENU_PRESS_DRAG_MOVE_PX }
  expect(finishMenuPress(press, release, 'delete')).toBe('keep')
})

test('the original pointer and button own the entire gesture', () => {
  const press = startMenuPress<string>(down, null, false)
  const other = { ...down, pointerId: 9, clientY: 130 }
  expect(trackMenuPress(press, other)).toBe(false)
  expect(finishMenuPress(press, other, 'rename')).toBe('ignore')
  expect(finishMenuPress(press, { ...down, button: 2, clientY: 130 }, 'rename')).toBe('ignore')
  expect(press.moved).toBe(false)
  expect(finishMenuPress(press, { ...down, clientY: 130 }, 'open')).toBe('click')
})

test('a drag back to the starting point still counts as dragging out', () => {
  const press = startMenuPress(down, null, false)
  trackMenuPress(press, { ...down, clientX: down.clientX + MENU_PRESS_DRAG_MOVE_PX + 1 })
  trackMenuPress(press, down)
  expect(finishMenuPress(press, down, null)).toBe('dismiss')
})

test('repeating the trigger click closes the menu but another drag can choose an option', () => {
  expect(finishMenuPress(startMenuPress(down, null, false), down, null)).toBe('keep')
  expect(finishMenuPress(startMenuPress(down, null, true), down, null)).toBe('dismiss')
  const press = startMenuPress<string>(down, null, true)
  expect(finishMenuPress(press, { ...down, clientY: 120 }, 'sfw')).toBe('click')
})

test('only crossing options needs a synthetic click; the same option gets its native click', () => {
  const release = { ...down, clientX: 110 }
  expect(finishMenuPress(startMenuPress(down, 'open', true), release, 'open')).toBe('keep')
  expect(finishMenuPress(startMenuPress(down, 'open', true), release, 'rename')).toBe('click')
  expect(finishMenuPress(startMenuPress(down, 'open', true), release, null)).toBe('dismiss')
})
