import {
  DEFAULT_PAGE_TURN_EFFECT,
  PAGE_TURN_EFFECT_OPTIONS,
  getPageTurnAnimation,
  isPageTurnEffect,
} from '../../src/web/components/MangaViewer/page-turn'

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
