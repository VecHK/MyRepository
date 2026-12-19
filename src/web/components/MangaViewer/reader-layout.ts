export const READER_SPREAD_PAGE_COUNT = 2
const DEFAULT_PRELOAD_RANGE = 4
const MIN_OFFSET_PAGE_SEARCH_PAGES = 4
const OFFSET_PAGE_SEARCH_STEP_DIVISOR = 6

export type ReaderDirection = 'rtl' | 'ltr'
export type ReaderEdge = 'left' | 'right' | 'center'

export type ReaderPage = {
  width: number
  height: number
  failure?: boolean
}

export type ReaderViewport = {
  width: number
  height: number
}

export type SpreadPage = {
  index: number
  width: number
  height: number
}

export type ReaderSpread = {
  start: number
  end: number
  pages: SpreadPage[]
}

function isUsable(page: ReaderPage): boolean {
  return !page.failure && page.width > 0 && page.height > 0
}

function isPortrait(page: ReaderPage): boolean {
  return page.height >= page.width
}

function fitHeightWidth(page: ReaderPage, viewport: ReaderViewport): number {
  return viewport.height * (page.width / page.height)
}

function singlePage(
  page: ReaderPage,
  index: number,
  viewport: ReaderViewport,
): SpreadPage {
  if (!isUsable(page) || viewport.width <= 0 || viewport.height <= 0) {
    return { index, width: 0, height: 0 }
  }

  const width = fitHeightWidth(page, viewport)
  if (width > viewport.width) {
    return {
      index,
      width: viewport.width,
      height: viewport.width * (page.height / page.width),
    }
  }
  return { index, width, height: viewport.height }
}

function twoPageSpread(
  pages: ReaderPage[],
  start: number,
  viewport: ReaderViewport,
): ReaderSpread {
  return {
    start,
    end: start + 1,
    pages: [
      {
        index: start,
        width: fitHeightWidth(pages[start], viewport),
        height: viewport.height,
      },
      {
        index: start + 1,
        width: fitHeightWidth(pages[start + 1], viewport),
        height: viewport.height,
      },
    ],
  }
}

export function buildSpreads(
  pages: ReaderPage[],
  viewport: ReaderViewport,
  offset_single_index?: number | null,
  single_page_mode: boolean = false,
): ReaderSpread[] {
  if (single_page_mode) {
    return pages.map((page, index) => ({
      start: index,
      end: index,
      pages: [singlePage(page, index, viewport)],
    }))
  }

  const spreads: ReaderSpread[] = []
  const offset = (
    offset_single_index !== undefined &&
    offset_single_index !== null &&
    Number.isSafeInteger(offset_single_index) &&
    offset_single_index > 0 &&
    offset_single_index < pages.length - 1
  ) ? offset_single_index : null

  let index = 0
  while (index < pages.length) {
    const is_first = index === 0
    const is_last = index === pages.length - 1
    const forced_single = is_first || is_last || index === offset
    const next_is_forced_single = index + 1 === offset

    if (
      !forced_single &&
      !next_is_forced_single &&
      index + 1 < pages.length - 1 &&
      isUsable(pages[index]) &&
      isUsable(pages[index + 1]) &&
      isPortrait(pages[index]) &&
      isPortrait(pages[index + 1]) &&
      fitHeightWidth(pages[index], viewport) + fitHeightWidth(pages[index + 1], viewport) <= viewport.width
    ) {
      spreads.push(twoPageSpread(pages, index, viewport))
      index += READER_SPREAD_PAGE_COUNT
    } else {
      spreads.push({
        start: index,
        end: index,
        pages: [singlePage(pages[index], index, viewport)],
      })
      index += 1
    }
  }

  return spreads
}

export function getPreloadPageIndices(
  current_page_index: number,
  total_pages: number,
  range: number = DEFAULT_PRELOAD_RANGE,
): number[] {
  if (current_page_index < 0 || total_pages <= 0) {
    return []
  }

  const start = Math.max(0, current_page_index - range)
  const end = Math.min(total_pages - 1, current_page_index + range)
  const indices: number[] = []
  for (let index = start; index <= end; index++) {
    indices.push(index)
  }
  return indices
}

export function getSpreadIndexForPage(
  spreads: ReaderSpread[],
  page_index: number,
): number {
  return spreads.findIndex(spread => (
    page_index >= spread.start && page_index <= spread.end
  ))
}

export function orderSpreadPagesForDirection(
  spread: ReaderSpread,
  direction: ReaderDirection,
): SpreadPage[] {
  return direction === 'rtl' ? [...spread.pages].reverse() : spread.pages
}

export function getPageTurnDelta(
  direction: ReaderDirection,
  edge: ReaderEdge,
): -1 | 0 | 1 {
  if (edge === 'center') {
    return 0
  }
  if (direction === 'rtl') {
    return edge === 'left' ? 1 : -1
  }
  return edge === 'left' ? -1 : 1
}

export function findOffsetPageIndex(pages: ReaderPage[]): number | null {
  if (pages.length < MIN_OFFSET_PAGE_SEARCH_PAGES) {
    return null
  }

  let index = Math.max(1, Math.floor((pages.length - 1) / OFFSET_PAGE_SEARCH_STEP_DIVISOR))
  if (index >= pages.length - 1) {
    return null
  }

  for (; index > 1; index--) {
    const candidate = pages[index - 1]
    if (candidate.width > candidate.height) {
      break
    }
  }

  return index
}
