import {
  getEdgeProbeX,
  getScrollAlignmentDelta,
  getScrollEdge,
  pickEdgePage,
} from '../../src/web/components/MangaViewer/scroll-layout'

test('maps reading direction to the active scroll edge', () => {
  expect(getScrollEdge('rtl')).toBe('right')
  expect(getScrollEdge('ltr')).toBe('left')
  expect(getEdgeProbeX('rtl', 1000)).toBe(999)
  expect(getEdgeProbeX('ltr', 1000)).toBe(1)
})

test('aligns the current page to the correct viewport edge', () => {
  const viewer = { left: 0, width: 1000 }
  expect(getScrollAlignmentDelta('rtl', viewer, { left: 400, right: 900 }))
    .toBe(-100)
  expect(getScrollAlignmentDelta('rtl', viewer, { left: 900, right: 1400 }))
    .toBe(400)
  expect(getScrollAlignmentDelta('ltr', viewer, { left: 400, right: 900 }))
    .toBe(400)
  expect(getScrollAlignmentDelta('ltr', viewer, { left: -200, right: 300 }))
    .toBe(-200)
})

test('picks the edge page according to reading direction', () => {
  const pages = [
    { id: 1, left: 0, right: 500, width: 500 },
    { id: 2, left: 500, right: 1000, width: 500 },
    { id: 3, left: 1000, right: 1500, width: 500 },
  ]

  expect(pickEdgePage(pages, 'rtl', 1000)?.id).toBe(2)
  expect(pickEdgePage(pages, 'ltr', 1000)?.id).toBe(1)
  expect(pickEdgePage([], 'rtl', 1000)).toBe(null)
})
