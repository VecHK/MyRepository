import {
  READER_SPREAD_PAGE_COUNT,
  orderSpreadPagesForDirection,
  type ReaderDirection,
  type ReaderSpread,
  type SpreadPage,
} from './reader-layout'
import {
  PAGE_TURN_ANGLE_DEG,
  type PageTurnAnimation,
} from './page-turn'

export type PageTurnSide = 'left' | 'right'

export type PageSlotRect = {
  page: SpreadPage
  left: number
  top: number
  width: number
  height: number
}

export type PageTurnPlan =
  | {
      kind: 'two-page'
      side: PageTurnSide
      static_page: PageSlotRect
      bottom_page: PageSlotRect
      front_page: PageSlotRect
      back_page: PageSlotRect
      leaf_rect: PageSlotRect
      animation: PageTurnAnimation
    }
  | {
      kind: 'single-sheet'
      front_page: PageSlotRect
      back_page: PageSlotRect
      leaf_rect: PageSlotRect
      animation: PageTurnAnimation
    }
  | {
      kind: 'spread-sheet'
      front_spread: ReaderSpread
      back_spread: ReaderSpread
      leaf_rect: PageSlotRect
      animation: PageTurnAnimation
    }
  | { kind: 'none' }

const NEAR_EQUAL_ABS_TOLERANCE = 2
const NEAR_EQUAL_RELATIVE_TOLERANCE = 0.02

function nearly_equal(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(
    NEAR_EQUAL_ABS_TOLERANCE,
    Math.max(a, b) * NEAR_EQUAL_RELATIVE_TOLERANCE,
  )
}

function layoutSpread(
  spread: ReaderSpread,
  direction: ReaderDirection,
  viewport_width: number,
  viewport_height: number,
): PageSlotRect[] {
  const pages = orderSpreadPagesForDirection(spread, direction)
  const total_width = pages.reduce((sum, page) => sum + page.width, 0)
  let left = (viewport_width - total_width) / 2

  return pages.map(page => {
    const rect = {
      page,
      left,
      top: (viewport_height - page.height) / 2,
      width: page.width,
      height: page.height,
    }
    left += page.width
    return rect
  })
}

function getFlipSide(direction: ReaderDirection, delta: -1 | 1): PageTurnSide {
  if (direction === 'ltr') {
    return delta === 1 ? 'right' : 'left'
  }
  return delta === 1 ? 'left' : 'right'
}

function twoPageAnimation(side: PageTurnSide): PageTurnAnimation {
  return side === 'right'
    ? { origin: 'left', angle: -PAGE_TURN_ANGLE_DEG }
    : { origin: 'right', angle: PAGE_TURN_ANGLE_DEG }
}

export function canAnimatePageTurn(
  from: ReaderSpread,
  to: ReaderSpread,
  _direction: ReaderDirection,
): boolean {
  return from.pages.length > 0 && to.pages.length > 0
}

export function planPageTurn(
  from: ReaderSpread,
  to: ReaderSpread,
  direction: ReaderDirection,
  delta: -1 | 1,
  viewport_width: number,
  viewport_height: number,
): PageTurnPlan {
  if (!canAnimatePageTurn(from, to, direction)) {
    return { kind: 'none' }
  }

  const current = layoutSpread(from, direction, viewport_width, viewport_height)
  const target = layoutSpread(to, direction, viewport_width, viewport_height)

  if (current.length === 1 && target.length === 1) {
    const front = current[0]
    const back = target[0]
    const width = Math.max(front.width, back.width)
    const height = Math.max(front.height, back.height)
    const leaf = {
      page: front.page,
      left: (viewport_width - width) / 2,
      top: (viewport_height - height) / 2,
      width,
      height,
    }
    return {
      kind: 'single-sheet',
      front_page: front,
      back_page: back,
      leaf_rect: leaf,
      animation: {
        origin: 'center',
        angle: direction === 'rtl' ? PAGE_TURN_ANGLE_DEG : -PAGE_TURN_ANGLE_DEG,
      },
    }
  }

  if (
    current.length !== READER_SPREAD_PAGE_COUNT ||
    target.length !== READER_SPREAD_PAGE_COUNT ||
    !nearly_equal(current[0].width, target[0].width) ||
    !nearly_equal(current[1].width, target[1].width)
  ) {
    const first_page = from.pages[0]
    return {
      kind: 'spread-sheet',
      front_spread: from,
      back_spread: to,
      leaf_rect: {
        page: first_page,
        left: 0,
        top: 0,
        width: viewport_width,
        height: viewport_height,
      },
      animation: {
        origin: 'center',
        angle: direction === 'rtl' ? PAGE_TURN_ANGLE_DEG : -PAGE_TURN_ANGLE_DEG,
      },
    }
  }

  const side = getFlipSide(direction, delta)
  const flip_index = side === 'right' ? 1 : 0
  const static_index = side === 'right' ? 0 : 1
  const leaf = current[flip_index]
  const static_page = current[static_index]

  return {
    kind: 'two-page',
    side,
    static_page,
    bottom_page: target[flip_index],
    front_page: current[flip_index],
    back_page: target[static_index],
    leaf_rect: leaf,
    animation: twoPageAnimation(side),
  }
}
