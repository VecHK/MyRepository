import {
  DEFAULT_PAGE_TURN_EFFECT,
  PAGE_TURN_EFFECT_OPTIONS,
  getPageTurnAnimation,
  getDragProgress,
  getRelease,
  recordDragSample,
  isPageTurnEffect,
} from '../../src/web/components/MangaViewer/page-turn'
import { curlPoint } from '../../src/web/components/MangaViewer/page-curl'

test('a bound sheet turns across the spine and a centered sheet stays within a single width', () => {
  expect(getDragProgress(-20, 500, true)).toBe(0)
  expect(getDragProgress(500, 500, true)).toBeCloseTo(0.5)
  expect(getDragProgress(1500, 500, true)).toBe(1)
  expect(getDragProgress(250, 500, false)).toBeCloseTo(0.5)
  expect(getDragProgress(700, 500, false)).toBe(1)
})

test('short slow drags return, one third of the page completes, recent velocity can override both', () => {
  expect(getRelease(199, 600, 0.3, []).finish).toBe(false)
  expect(getRelease(200, 600, 0.3, []).finish).toBe(true)
  const samples = [{ x: 0, time: 0 }]
  recordDragSample(samples, { x: 30, time: 40 })
  expect(getRelease(30, 600, 0.1, samples).finish).toBe(true)
  expect(getRelease(22, 600, 0.1, samples).finish).toBe(false)
  recordDragSample(samples, { x: 30, time: 150 })
  expect(getRelease(30, 600, 0.1, samples).finish).toBe(false)
  recordDragSample(samples, { x: 350, time: 300 })
  recordDragSample(samples, { x: 250, time: 360 })
  expect(getRelease(250, 600, 0.4, samples).finish).toBe(false)
})

test('the sheet lies flat at both ends and bends without stretching at mid-turn', () => {
  for (const centered of [true, false]) {
    let previous = curlPoint(0, 0.5, centered)
    let length = 0
    for (let i = 0; i <= 64; i++) {
      const u = i / 64
      const front = curlPoint(u, 0, centered)
      const back = curlPoint(u, 1, centered)
      expect(front.z).toBeCloseTo(0)
      expect(back.z).toBeCloseTo(0)
      expect(front.x).toBeCloseTo(centered ? u - 0.5 : u)
      expect(back.x).toBeCloseTo(-front.x)
      const point = curlPoint(u, 0.5, centered)
      length += Math.hypot(point.x - previous.x, point.z - previous.z)
      previous = point
    }
    expect(length).toBeCloseTo(1, 4)
    expect(Math.abs(curlPoint(0.5, 0.5, centered).x)).toBeGreaterThan(0.2)
  }
  const spine = curlPoint(0, 0.4, false)
  expect(Math.hypot(spine.x, spine.z)).toBe(0)
})

test('defines the current page turn effects', () => {
  expect(DEFAULT_PAGE_TURN_EFFECT).toBe('flip-3d')
  expect(PAGE_TURN_EFFECT_OPTIONS.map(option => option.label)).toEqual([
    '无',
    '3D翻页',
  ])
  expect(isPageTurnEffect('none')).toBe(true)
  expect(isPageTurnEffect('flip-3d')).toBe(true)
  expect(isPageTurnEffect('curl')).toBe(false)
})

test('chooses the page turn hinge from direction and delta', () => {
  expect(getPageTurnAnimation('ltr', 1)).toEqual({
    origin: 'center',
    angle: -180,
  })
  expect(getPageTurnAnimation('ltr', -1)).toEqual({
    origin: 'center',
    angle: 180,
  })
  expect(getPageTurnAnimation('rtl', 1)).toEqual({
    origin: 'center',
    angle: 180,
  })
  expect(getPageTurnAnimation('rtl', -1)).toEqual({
    origin: 'center',
    angle: -180,
  })
})
