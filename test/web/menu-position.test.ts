import {
  computeMenuPosition,
  type RectLike,
} from '../../src/web/views/Library/shared/menu-position'

function rect(top: number, left: number, width: number, height: number): RectLike {
  return {
    top,
    left,
    width,
    height,
    bottom: top + height,
    right: left + width,
  }
}

const viewport = { width: 800, height: 600 }
const menu = rect(0, 0, 150, 120)

test('places the menu below when there is room', () => {
  const trigger = rect(100, 400, 24, 24)
  expect(computeMenuPosition({ trigger, menu, viewport })).toEqual({
    top: 128,
    left: 274,
    placement: 'below',
  })
})

test('flips above near the bottom edge', () => {
  const trigger = rect(550, 400, 24, 24)
  expect(computeMenuPosition({ trigger, menu, viewport })).toEqual({
    top: 426,
    left: 274,
    placement: 'above',
  })
})

test('clamps horizontally at the right and left edges', () => {
  const trigger = rect(100, 780, 24, 24)
  expect(computeMenuPosition({ trigger, menu, viewport })).toMatchObject({
    left: 642,
    placement: 'below',
  })

  const left_trigger = rect(100, 0, 24, 24)
  expect(computeMenuPosition({ trigger: left_trigger, menu, viewport })).toMatchObject({
    left: 8,
    placement: 'below',
  })
})

test('clamps a menu wider than the viewport', () => {
  const wide_menu = rect(0, 0, 900, 120)
  const trigger = rect(100, 400, 24, 24)
  expect(computeMenuPosition({ trigger, menu: wide_menu, viewport })).toMatchObject({
    left: 8,
  })
})

test('clamps vertically when neither side fits', () => {
  const tall_menu = rect(0, 0, 150, 590)
  const trigger = rect(300, 400, 24, 24)
  expect(computeMenuPosition({ trigger, menu: tall_menu, viewport })).toMatchObject({
    top: 8,
  })
})

test('anchors a context menu to the cursor start point', () => {
  const trigger = rect(100, 400, 0, 0)
  expect(computeMenuPosition({
    trigger,
    menu,
    viewport,
    align: 'start',
    gap: 0,
  })).toEqual({
    top: 100,
    left: 400,
    placement: 'below',
  })
})

test('clamps and flips a context menu near viewport edges', () => {
  const trigger = rect(550, 780, 0, 0)
  expect(computeMenuPosition({
    trigger,
    menu,
    viewport,
    align: 'start',
    gap: 0,
  })).toEqual({
    top: 430,
    left: 642,
    placement: 'above',
  })
})
