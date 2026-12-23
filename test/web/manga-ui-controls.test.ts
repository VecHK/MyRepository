import {
  getKeyboardPageDelta,
  getPointerZone,
  getSwipePageDelta,
  isPointInExpandedRect,
} from '../../src/web/components/MangaViewer/ui-controls'

test('splits the viewport into 25/50/25 percent zones', () => {
  expect(getPointerZone(0, 1000)).toBe('left')
  expect(getPointerZone(249, 1000)).toBe('left')
  expect(getPointerZone(250, 1000)).toBe('center')
  expect(getPointerZone(750, 1000)).toBe('center')
  expect(getPointerZone(751, 1000)).toBe('right')
  expect(getPointerZone(1000, 1000)).toBe('right')
})

test('checks the toolbar hover area with 25px padding', () => {
  const rect = { left: 100, right: 300, top: 500, bottom: 550 }
  expect(isPointInExpandedRect({ x: 75, y: 500 }, rect, 25)).toBe(true)
  expect(isPointInExpandedRect({ x: 74, y: 500 }, rect, 25)).toBe(false)
  expect(isPointInExpandedRect({ x: 300, y: 575 }, rect, 25)).toBe(true)
  expect(isPointInExpandedRect({ x: 300, y: 576 }, rect, 25)).toBe(false)
})

test('maps swipe gestures by reading direction', () => {
  expect(getSwipePageDelta('rtl', 80, 10)).toBe(1)
  expect(getSwipePageDelta('rtl', -80, 10)).toBe(-1)
  expect(getSwipePageDelta('ltr', -80, 10)).toBe(1)
  expect(getSwipePageDelta('ltr', 80, 10)).toBe(-1)
  expect(getSwipePageDelta('rtl', 30, 5)).toBe(0)
  expect(getSwipePageDelta('rtl', 80, 100)).toBe(0)
})

test('maps keyboard arrows by reading direction', () => {
  expect(getKeyboardPageDelta('rtl', 'ArrowLeft')).toBe(1)
  expect(getKeyboardPageDelta('rtl', 'ArrowRight')).toBe(-1)
  expect(getKeyboardPageDelta('ltr', 'ArrowLeft')).toBe(-1)
  expect(getKeyboardPageDelta('ltr', 'ArrowRight')).toBe(1)
  expect(getKeyboardPageDelta('rtl', 'Escape')).toBe(0)
})

test('vertical arrows remain available for the toolbar selects', () => {
  for (const direction of ['ltr', 'rtl'] as const) {
    expect(getKeyboardPageDelta(direction, 'ArrowDown')).toBe(0)
    expect(getKeyboardPageDelta(direction, 'ArrowUp')).toBe(0)
  }
})
