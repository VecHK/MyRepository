import {
  buildSpreads,
  findOffsetPageIndex,
  getPageTurnDelta,
  getPreloadPageIndices,
  getSpreadIndexForPage,
  orderSpreadPagesForDirection,
  type ReaderPage,
} from '../../src/web/components/MangaViewer/reader-layout'

const portrait = (width = 500): ReaderPage => ({ width, height: 1000 })
const landscape = (): ReaderPage => ({ width: 1200, height: 1000 })

test('first and last pages are single and portrait pages can pair', () => {
  const pages = [
    portrait(800),
    portrait(500),
    portrait(500),
    landscape(),
    portrait(800),
  ]
  const spreads = buildSpreads(pages, { width: 1000, height: 1000 })

  expect(spreads.map(spread => spread.pages.map(page => page.index))).toEqual([
    [0],
    [1, 2],
    [3],
    [4],
  ])
  expect(spreads[1].pages.map(page => page.width)).toEqual([500, 500])
})

test('two portrait pages that are too wide become single pages', () => {
  const pages = [portrait(400), portrait(500), portrait(500), portrait(800)]
  const spreads = buildSpreads(pages, { width: 800, height: 1000 })

  expect(spreads.map(spread => spread.pages.map(page => page.index))).toEqual([
    [0],
    [1],
    [2],
    [3],
  ])
})

test('single pages use fit-width only when fit-height would overflow', () => {
  const wide_pages = [{ width: 2000, height: 1000 }]
  const wide = buildSpreads(wide_pages, { width: 1000, height: 1000 })
  expect(wide[0].pages[0]).toMatchObject({ width: 1000, height: 500 })

  const narrow_pages = [portrait(500)]
  const narrow = buildSpreads(narrow_pages, { width: 1000, height: 1000 })
  expect(narrow[0].pages[0]).toMatchObject({ width: 500, height: 1000 })
})

test('offset page marks the reader.js target page as single', () => {
  expect(findOffsetPageIndex([portrait(), portrait(), portrait()])).toBeNull()

  const pages = Array.from({ length: 7 }, () => portrait())
  expect(findOffsetPageIndex(pages)).toBe(1)

  const normal = buildSpreads(pages, { width: 1000, height: 1000 })
  expect(normal.map(spread => spread.pages.map(page => page.index))).toEqual([
    [0], [1, 2], [3, 4], [5], [6],
  ])

  const offset_idx = findOffsetPageIndex(pages)!
  const offset = buildSpreads(pages, { width: 1000, height: 1000 }, offset_idx)
  expect(offset.map(spread => spread.pages.map(page => page.index))).toEqual([
    [0], [1], [2, 3], [4, 5], [6],
  ])
})

test('single page mode renders every page as a single page', () => {
  const pages = [
    portrait(800),
    portrait(500),
    { width: 2000, height: 1000 },
    portrait(500),
  ]
  const spreads = buildSpreads(
    pages,
    { width: 1000, height: 1000 },
    1,
    true,
  )

  expect(spreads.map(spread => spread.pages.map(page => page.index))).toEqual([
    [0], [1], [2], [3],
  ])
  expect(spreads[2].pages[0]).toMatchObject({ width: 1000, height: 500 })
})

test('preloads the current page plus four pages before and after', () => {
  expect(getPreloadPageIndices(0, 10)).toEqual([0, 1, 2, 3, 4])
  expect(getPreloadPageIndices(5, 10)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
  expect(getPreloadPageIndices(8, 10)).toEqual([4, 5, 6, 7, 8, 9])
  expect(getPreloadPageIndices(9, 10)).toEqual([5, 6, 7, 8, 9])
  expect(getPreloadPageIndices(-1, 10)).toEqual([])
  expect(getPreloadPageIndices(0, 0)).toEqual([])
})

test('finds the spread containing a page', () => {
  const spreads = buildSpreads(
    [portrait(), portrait(), portrait(), portrait()],
    { width: 1000, height: 1000 },
  )
  expect(getSpreadIndexForPage(spreads, 0)).toBe(0)
  expect(getSpreadIndexForPage(spreads, 2)).toBe(1)
  expect(getSpreadIndexForPage(spreads, 99)).toBe(-1)
})

test('maps touch edges and keyboard keys by reading direction', () => {
  expect(getPageTurnDelta('rtl', 'left')).toBe(1)
  expect(getPageTurnDelta('rtl', 'right')).toBe(-1)
  expect(getPageTurnDelta('ltr', 'left')).toBe(-1)
  expect(getPageTurnDelta('ltr', 'right')).toBe(1)
  expect(getPageTurnDelta('rtl', 'center')).toBe(0)
})


test('orders spread pages according to reading direction', () => {
  const spreads = buildSpreads(
    [portrait(), portrait(500), portrait(500), portrait()],
    { width: 1000, height: 1000 },
  )
  const spread = spreads[1]
  expect(orderSpreadPagesForDirection(spread, 'ltr').map(page => page.index))
    .toEqual([1, 2])
  expect(orderSpreadPagesForDirection(spread, 'rtl').map(page => page.index))
    .toEqual([2, 1])

  const single = spreads[0]
  expect(orderSpreadPagesForDirection(single, 'rtl').map(page => page.index))
    .toEqual([0])
})
