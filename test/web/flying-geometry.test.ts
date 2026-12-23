import {
  DEFAULT_TARGET_ANGLE_DEG,
  getFlyingBookGeometry,
  getFlyingBookPose,
} from '../../src/web/views/Bookshelf/flying-geometry'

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
  const pose = getFlyingBookPose(geometry, 0, 0)
  expect(geometry.targetLeft + geometry.targetThickness / 2 + pose.x).toBeCloseTo(from.left + from.width / 2)
  expect(geometry.targetTop + geometry.targetHeight / 2 + pose.y).toBeCloseTo(from.top + from.height / 2)
  expect(pose.z + geometry.targetDepth * pose.scale / 2).toBeCloseTo(0)
  expect(pose.roll).toBeCloseTo(0)
  expect(geometry.angle).toBe(DEFAULT_TARGET_ANGLE_DEG)
})

test('RTL and LTR tip out, bank into opposite turns, cushion, and return cleanly', () => {
  const common = {
    from,
    viewportWidth: 1400,
    viewportHeight: 900,
    faceRatio: 0.68,
  }
  const rtl = getFlyingBookGeometry({ ...common, direction: 'rtl' })
  const ltr = getFlyingBookGeometry({ ...common, direction: 'ltr' })

  expect(rtl.targetLeft).toBe(ltr.targetLeft)
  expect(ltr.targetLeft + ltr.targetThickness / 2).toBeCloseTo(700)
  expect(ltr.angle).toBe(-DEFAULT_TARGET_ANGLE_DEG)
  for (const geometry of [ltr, rtl]) {
    const pull = getFlyingBookPose(geometry, 0.22, 0)
    expect(pull.x).toBeCloseTo(geometry.startX)
    expect(pull.yaw).toBeCloseTo(0)
    expect(pull.pitch).toBeLessThan(-8)
    expect(pull.z).toBeGreaterThan(-geometry.targetDepth * pull.scale / 2)

    const midFlight = getFlyingBookPose(geometry, 0.55, 0)
    expect(Math.abs(midFlight.roll)).toBeGreaterThan(1)

    const cushion = getFlyingBookPose(geometry, 0.84, 0)
    expect(Math.abs(cushion.yaw)).toBeGreaterThan(Math.abs(geometry.angle))

    const settled = getFlyingBookPose(geometry, 1, 0)
    expect(settled.yaw).toBeCloseTo(geometry.angle)
    expect(settled.roll).toBeCloseTo(0)
    expect(settled.frontLight).toBeGreaterThan(0.9)
    expect(settled.frontShade).toBeLessThan(0.03)
    const cameraHeight = settled.perspective * Math.sin(-settled.pitch * Math.PI / 180)
    expect(cameraHeight).toBeGreaterThan(geometry.targetHeight / 2)
    expect(settled.x).toBeCloseTo(0)
    expect(settled.scale).toBeCloseTo(1)
    expect(settled.actionsOpacity).toBe(1)

    // Idle hover breathes gently around the hero cover angle instead of spinning away.
    const idlePose = getFlyingBookPose(geometry, 1, 8000)
    expect(Math.abs(idlePose.yaw - geometry.angle)).toBeLessThan(3)

    // User drag/hover offsets apply when open and unwind completely when returned to shelf.
    const dragged = getFlyingBookPose(geometry, 1, 0, { yawOffset: 40, pitchOffset: 6 })
    expect(dragged.yaw).toBeCloseTo(geometry.angle + 40)
    const closingCushion = getFlyingBookPose(geometry, 0.84, 0, { closing: true })
    expect(Math.abs(closingCushion.yaw)).toBeLessThanOrEqual(Math.abs(geometry.angle))

    const returnPose = getFlyingBookPose(geometry, 0, 16900, { yawOffset: 120, pitchOffset: -15, closing: true })
    expect(returnPose.yaw).toBeCloseTo(0)
    expect(returnPose.pitch).toBeCloseTo(0)
    expect(returnPose.roll).toBeCloseTo(0)
    expect(returnPose.y).toBeCloseTo(geometry.startY)
    expect(returnPose.maskOpacity).toBe(0)
    expect(returnPose.actionsOpacity).toBe(0)
  }
})

test('the book fits in a narrow viewport with room for perspective', () => {
  const geometry = getFlyingBookGeometry({ from, viewportWidth: 360, viewportHeight: 800, faceRatio: 0.8, direction: 'rtl' })
  expect(geometry.targetDepth).toBeLessThan(312)
  expect(geometry.targetDepth / geometry.targetHeight).toBeCloseTo(0.8)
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
