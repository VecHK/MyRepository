import { getFlyingBookGeometry } from '../../src/web/views/Bookshelf/flying-geometry'

const from = {
  top: 200,
  left: 300,
  width: 52,
  height: 480,
}

test('flying book starts at the source spine size', () => {
  const geometry = getFlyingBookGeometry({
    from,
    viewportWidth: 1400,
    viewportHeight: 900,
    faceRatio: 0.68,
    direction: 'rtl',
  })

  expect(geometry.targetThickness * geometry.scale).toBeCloseTo(from.width)
  expect(geometry.targetHeight * geometry.scale).toBeCloseTo(from.height)
  expect(geometry.startX).toBeCloseTo(from.left - geometry.targetLeft)
  expect(geometry.startY).toBeCloseTo(from.top - geometry.targetTop)
  expect(geometry.angle).toBe(58)
})

test('RTL and LTR center the projected front cover on opposite sides', () => {
  const common = {
    from,
    viewportWidth: 1400,
    viewportHeight: 900,
    faceRatio: 0.68,
  }
  const rtl = getFlyingBookGeometry({ ...common, direction: 'rtl' })
  const ltr = getFlyingBookGeometry({ ...common, direction: 'ltr' })

  expect(rtl.targetLeft).toBeGreaterThan(ltr.targetLeft)
  expect(ltr.angle).toBe(-58)
})

test('geometry stays finite when the source rect is empty', () => {
  const geometry = getFlyingBookGeometry({
    from: { top: 0, left: 0, width: 0, height: 0 },
    viewportWidth: 1000,
    viewportHeight: 700,
    faceRatio: 0.68,
    direction: 'ltr',
  })

  expect(Number.isFinite(geometry.targetLeft)).toBe(true)
  expect(Number.isFinite(geometry.targetTop)).toBe(true)
  expect(geometry.targetThickness).toBeGreaterThan(0)
})

test('an inline preview can supply its own target height', () => {
  const geometry = getFlyingBookGeometry({
    from: { top: 0, left: 0, width: 24, height: 400 },
    viewportWidth: 800,
    viewportHeight: 520,
    faceRatio: 0.68,
    direction: 'rtl',
    targetHeight: 400,
  })

  expect(geometry.targetHeight).toBe(400)
  expect(geometry.targetThickness).toBe(24)
  expect(geometry.scale).toBe(1)
})

test('an inline preview can supply a 45 degree book angle', () => {
  const geometry = getFlyingBookGeometry({
    from: { top: 0, left: 0, width: 24, height: 400 },
    viewportWidth: 800,
    viewportHeight: 520,
    faceRatio: 0.68,
    direction: 'rtl',
    angle: 45,
  })

  expect(geometry.angle).toBe(45)
})
