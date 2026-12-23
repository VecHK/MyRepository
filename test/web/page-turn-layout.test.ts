import {
  canAnimatePageTurn,
  planPageTurn,
} from '../../src/web/components/MangaViewer/page-turn-layout'
import type {
  ReaderSpread,
  SpreadPage,
} from '../../src/web/components/MangaViewer/reader-layout'

function spread(indices: number[], width = 500): ReaderSpread {
  const pages: SpreadPage[] = indices.map(index => ({
    index,
    width,
    height: 1000,
  }))
  return {
    start: indices[0] ?? 0,
    end: indices[indices.length - 1] ?? 0,
    pages,
  }
}

test('requires matching page sizes for two-page animation', () => {
  expect(canAnimatePageTurn(spread([0, 1]), spread([2, 3]), 'ltr')).toBe(true)
  expect(canAnimatePageTurn(spread([0]), spread([1]), 'ltr')).toBe(true)
  expect(canAnimatePageTurn(spread([0, 1]), spread([2, 3]), 'rtl')).toBe(true)
  expect(canAnimatePageTurn(
    spread([0, 1], 500),
    spread([2, 3], 700),
    'ltr',
  )).toBe(true)
  expect(canAnimatePageTurn(spread([1]), spread([2, 3]), 'ltr')).toBe(true)
})

test('LTR forward turns the right page into the left', () => {
  const plan = planPageTurn(
    spread([0, 1]),
    spread([2, 3]),
    'ltr',
    1,
    1000,
    1000,
  )
  expect(plan.kind).toBe('two-page')
  if (plan.kind !== 'two-page') return

  expect(plan.side).toBe('right')
  expect(plan.front_page.page.index).toBe(1)
  expect(plan.back_page.page.index).toBe(2)
  expect(plan.static_page.page.index).toBe(0)
  expect(plan.bottom_page.page.index).toBe(3)
  expect(plan.animation).toEqual({ origin: 'left', angle: -180 })
  expect(plan.leaf_rect.left).toBe(500)
})

test('LTR backward and RTL forward turn the left page', () => {
  const ltr_back = planPageTurn(
    spread([0, 1]),
    spread([2, 3]),
    'ltr',
    -1,
    1000,
    1000,
  )
  const rtl_next = planPageTurn(
    spread([0, 1]),
    spread([2, 3]),
    'rtl',
    1,
    1000,
    1000,
  )

  expect(ltr_back.kind).toBe('two-page')
  expect(rtl_next.kind).toBe('two-page')
  if (ltr_back.kind !== 'two-page' || rtl_next.kind !== 'two-page') return

  expect(ltr_back.side).toBe('left')
  expect(ltr_back.front_page.page.index).toBe(0)
  expect(ltr_back.back_page.page.index).toBe(3)
  expect(ltr_back.animation).toEqual({ origin: 'right', angle: 180 })

  expect(rtl_next.side).toBe('left')
  expect(rtl_next.front_page.page.index).toBe(1)
  expect(rtl_next.back_page.page.index).toBe(2)
  expect(rtl_next.static_page.page.index).toBe(0)
  expect(rtl_next.bottom_page.page.index).toBe(3)
})

test('mismatched spreads use the whole-spread sheet fallback', () => {
  const plan = planPageTurn(
    spread([0, 1], 500),
    spread([2, 3], 700),
    'ltr',
    1,
    1000,
    1000,
  )
  expect(plan.kind).toBe('spread-sheet')
})

test('single-page spreads use a centered sheet', () => {
  const plan = planPageTurn(
    spread([0]),
    spread([1]),
    'ltr',
    1,
    1000,
    1000,
  )
  expect(plan.kind).toBe('single-sheet')
  if (plan.kind !== 'single-sheet') return
  expect(plan.animation.origin).toBe('center')
  expect(plan.front_page.page.index).toBe(0)
  expect(plan.back_page.page.index).toBe(1)
  expect(plan.leaf_rect.left).toBe(250)
})

test('single and mixed sheets reverse with reading direction and navigation delta', () => {
  for (const direction of ['ltr', 'rtl'] as const) {
    for (const delta of [1, -1] as const) {
      for (const target of [spread([2]), spread([2, 3])]) {
        const plan = planPageTurn(spread([1]), target, direction, delta, 1600, 1000)
        expect(plan.kind).toBe(target.pages.length === 1 ? 'single-sheet' : 'spread-sheet')
        if (plan.kind === 'none') throw new Error('expected a turn')
        expect(plan.animation.angle).toBe((direction === 'rtl' ? 180 : -180) * delta)
        expect(plan.leaf_rect.width).toBe(target.pages.length * 500)
        expect(plan.leaf_rect.left + plan.leaf_rect.width / 2).toBe(800)
      }
    }
  }
})

test('a missing image is navigable without constructing a zero-sized mesh', () => {
  expect(planPageTurn(spread([0]), spread([1], 0), 'ltr', 1, 1200, 1000)).toEqual({ kind: 'none' })
})
