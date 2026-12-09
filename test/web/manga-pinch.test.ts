import {
  MIN_PINCH_START_DISTANCE,
  PINCH_CLOSE_SCALE,
  getTouchDistance,
  shouldCloseFromPinch,
} from '../../src/web/components/MangaViewer/pinch'

test('calculates the distance between two touches', () => {
  expect(getTouchDistance(
    { clientX: 0, clientY: 0 },
    { clientX: 3, clientY: 4 },
  )).toBe(5)
})

test('closes only when a sufficiently large pinch-in is detected', () => {
  expect(shouldCloseFromPinch(200, 160)).toBe(false)
  expect(shouldCloseFromPinch(200, 140)).toBe(true)
  expect(shouldCloseFromPinch(MIN_PINCH_START_DISTANCE - 1, 1)).toBe(false)
  expect(shouldCloseFromPinch(40, 40 * PINCH_CLOSE_SCALE)).toBe(true)
})
