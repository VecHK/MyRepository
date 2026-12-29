import {
  collectBookTextureFileIds, parseBookTexture, type NormalizedCrop, type TextureSource,
} from '../../src/shared/book-texture'
import { bookThickness, getSpineDesign } from '../../src/web/views/Bookshelf/book-geometry'
import {
  defaultSpine, imageLayer, layerBox, moveLayer, scaleLayer, SPINE_HEADER, SPINE_CONTENT_BOTTOM,
} from '../../src/web/views/Bookshelf/spine-layout'
import {
  centeredMaxCrop, CROP_EDGES, fitView, frameCenter, initialCrop, moveFrame, nextClockwiseRotation,
  resizeFrame, rotatedCropAspect, rotatedCropBounds, sourceCrop, squareFrame, transformImage,
} from '../../src/web/views/Bookshelf/spine-crop'

const source: TextureSource = {
  file_id: 'illustration.png' as TextureSource['file_id'], width: 600, height: 900,
  crop: { x: 0.25, y: 0.1, width: 0.5, height: 0.8 },
}
const cover = { ...source, file_id: 'cover.png' }
const design = defaultSpine('银河书店')
design.thickness = 30
design.layers.push(imageLayer(source, 0))

function expectCrop(actual: NormalizedCrop, expected: NormalizedCrop) {
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    expect(actual[key]).toBeCloseTo(expected[key], 8)
  }
}

test.each(['single', 'spread'])('keeps editable %s spines in custom-spine and normalizes legacy no-spine spine_design', kind => {
  const faces = kind === 'single' ? { front: cover } : { left: cover, right: cover }
  const no_spine_config = {
    version: 2, mode: 'no-spine', sources: kind === 'single' ? [cover] : [cover, cover],
    assets: { kind, faces, thumbs: faces },
  }
  const plain_no_spine = parseBookTexture(no_spine_config)
  expect(plain_no_spine).toEqual(no_spine_config)
  expect(getSpineDesign(plain_no_spine)).toBeUndefined()
  expect(bookThickness(plain_no_spine, 0.07)).toBe(52)

  const custom_config = {
    ...no_spine_config,
    mode: 'custom-spine',
    spine_design: design,
  }
  const saved = parseBookTexture(JSON.stringify(custom_config))
  expect(saved).toEqual(custom_config)
  expect(getSpineDesign(saved)).toEqual(design)
  expect(bookThickness(saved, 0.07)).toBe(30)
  expect(collectBookTextureFileIds(saved!)).toContain(source.file_id)

  const legacy_with_spine = parseBookTexture(JSON.stringify({ ...no_spine_config, spine_design: design }))
  expect(legacy_with_spine).toEqual(custom_config)
  expect(getSpineDesign(legacy_with_spine)).toEqual(design)

  expect(parseBookTexture({ ...no_spine_config, mode: 'custom-spine' })).toBeNull()
  expect(parseBookTexture({ ...custom_config, spine_design: { ...design, thickness: 0 } })).toBeNull()
  expect(parseBookTexture({ ...custom_config, spine_design: { ...design, layers: [{ kind: 'image' }] } })).toBeNull()
})

test('text stays below the logo and fits long titles at minimum thickness', () => {
  const title = defaultSpine('星空书店'.repeat(14)).layers[0]
  const box = layerBox(moveLayer(title, 24, -500, -500), 24)
  expect(box.y).toBeCloseTo(SPINE_HEADER)
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height).toBeLessThanOrEqual(SPINE_CONTENT_BOTTOM)
  expect(moveLayer(title, 24, 1, 0, true).x).toBe(0.5)
  expect(moveLayer(title, 24, 1, 0).x).toBeGreaterThan(0.5)
})

test('vertical English uses the width of the word alongside upright Chinese characters', () => {
  const height = (text: string) => layerBox(defaultSpine(text).layers[0], 52).height
  expect(height('测试Test')).toBeCloseTo(height('测试') + height('Test'))
  expect(height('测试Test')).toBeLessThan(height('测试书脊排版'))
  expect(height('测试')).toBeCloseTo(2 * 24 * 1.06)
})

test('resizing preserves the cropped aspect ratio and dragging respects both edges', () => {
  const image = imageLayer(source, 1)
  const scaled = scaleLayer(image, 60, 10, 10)
  const box = layerBox(moveLayer(scaled, 60, 500, 500), 60)
  expect(box.width).toBeGreaterThan(layerBox(image, 60).width)
  expect(box.width / box.height).toBeCloseTo(300 / 720)
  expect(box.x + box.width).toBeCloseTo(60)
  expect(box.y + box.height).toBeCloseTo(SPINE_CONTENT_BOTTOM)
})

test('old layers clear the item number without modifying stored positions', () => {
  const layer = { ...imageLayer(source, 0), y: 0.99 }
  for (const width of [24, 52, 80]) {
    const box = layerBox(layer, width)
    expect(box.y + box.height).toBeCloseTo(444)
    expect(layer.y).toBe(0.99)
  }
})

test.each([[600, 1200], [1500, 800]])('round and square frames stay square in %i × %i original pixels', (width, height) => {
  const image = { ...source, width, height }
  const frame = initialCrop(image, 'circle')
  expect(frame).toEqual(initialCrop(image, 'square'))
  expect(frame.width * width).toBeCloseTo(frame.height * height)
  for (const corner of ['nw', 'ne', 'sw', 'se'] as const) {
    for (const delta of [{ x: -1, y: 0.4 }, { x: 0.1, y: -0.1 }, { x: 0.8, y: 0.9 }]) {
      const resized = resizeFrame(frame, corner, delta, image, true)
      const moved = moveFrame(resized, delta)
      expect(moved.width * width).toBeCloseTo(moved.height * height)
      expect(moved.x).toBeGreaterThanOrEqual(0)
      expect(moved.y).toBeGreaterThanOrEqual(0)
      expect(moved.x + moved.width).toBeLessThanOrEqual(1)
      expect(moved.y + moved.height).toBeLessThanOrEqual(1)
    }
  }
  const rect = resizeFrame(frame, 'se', { x: 0.1, y: 0 }, image, false)
  expect(rect.width * width).toBeGreaterThan(rect.height * height)
  expect(squareFrame(rect, image).width).toBeCloseTo(frame.width)
})

test('zoom, pan and fit map the selection back into the full original', () => {
  const frame = initialCrop(source, 'circle')
  const center = frameCenter(frame)
  const zoomed = transformImage(fitView(frame), 20, center)
  expect(zoomed.zoom).toBe(8)
  const crop = sourceCrop(zoomed)
  expect(crop.width).toBeCloseTo(frame.width / 8)
  expect(frameCenter(crop).y).toBeCloseTo(center.y)
  const moved = sourceCrop(transformImage(zoomed, 8, center, { x: 1, y: 0 }))
  expect(moved.x).toBeLessThan(crop.x)
  expect(moved.y).toBeGreaterThan(crop.y)
  expect(sourceCrop(fitView(moved))).toEqual(moved)
})

test('image layer rotation is validated, preserved and reflected in layout aspect', () => {
  const layer = imageLayer(source, 0)
  const make_config = (rotation: unknown) => ({
    version: 2,
    mode: 'custom-spine',
    spine_design: {
      thickness: 30,
      background: '#ffffff',
      layers: [{ ...layer, rotation }],
    },
    sources: [cover],
    assets: { kind: 'single', faces: { front: cover }, thumbs: { front: cover } },
  })

  for (const rotation of [0, 90, 180, 270]) {
    const parsed = parseBookTexture(JSON.stringify(make_config(rotation)))
    expect(parsed).not.toBeNull()
    expect(getSpineDesign(parsed)?.layers[0]).toMatchObject({ rotation })
  }
  for (const rotation of [-90, 45, 360, '90', null]) {
    expect(parseBookTexture(make_config(rotation))).toBeNull()
  }

  const normal = layerBox(layer, 60)
  const rotated = layerBox({ ...layer, rotation: 90 }, 60)
  expect(normal.width / normal.height).toBeCloseTo(300 / 720)
  expect(rotated.width / rotated.height).toBeCloseTo(720 / 300)
})

test('rotation applies to the cropped result without changing crop geometry', () => {
  const crop = { x: 0.1, y: 0.2, width: 0.5, height: 0.3 }
  expectCrop(rotatedCropBounds(crop, 90), { x: 0.2, y: 0.1, width: 0.3, height: 0.5 })
  expectCrop(rotatedCropBounds(crop, 180), crop)
  expectCrop(rotatedCropBounds(crop, 270), { x: 0.2, y: 0.1, width: 0.3, height: 0.5 })
  expect(rotatedCropAspect(source, crop, 0)).toBeCloseTo(300 / 270)
  expect(rotatedCropAspect(source, crop, 90)).toBeCloseTo(270 / 300)
  expect(rotatedCropAspect(source, crop, 180)).toBeCloseTo(300 / 270)
  expect(rotatedCropAspect(source, crop, 270)).toBeCloseTo(270 / 300)
  expect(nextClockwiseRotation(0)).toBe(90)
  expect(nextClockwiseRotation(270)).toBe(0)

  const square = initialCrop(source, 'circle')
  expect(square.width * source.width).toBeCloseTo(square.height * source.height)
  expect(rotatedCropAspect(source, square, 90)).toBeCloseTo(1)
  const resized = resizeFrame(square, 'e', { x: 0.02, y: 0 }, source, true)
  expect(resized.width * source.width).toBeCloseTo(resized.height * source.height)
})

test('centered max crops fit the requested aspect inside the new image', () => {
  const cases = [
    {
      aspect: 1,
      image: { width: 300, height: 1200 },
      expected: { x: 0, y: 0.375, width: 1, height: 0.25 },
    },
    {
      aspect: 3 / 4,
      image: { width: 1600, height: 900 },
      expected: { x: 0.2890625, y: 0, width: 0.421875, height: 1 },
    },
    {
      aspect: 3 / 4,
      image: { width: 900, height: 1600 },
      expected: { x: 0, y: 0.125, width: 1, height: 0.75 },
    },
    {
      aspect: 2,
      image: { width: 1000, height: 1000 },
      expected: { x: 0, y: 0.25, width: 1, height: 0.5 },
    },
    {
      aspect: 16 / 9,
      image: { width: 1920, height: 1080 },
      expected: { x: 0, y: 0, width: 1, height: 1 },
    },
  ]
  for (const { aspect, image, expected } of cases) {
    const crop = centeredMaxCrop(aspect, image)
    expectCrop(crop, expected)
    expect(crop.x).toBeCloseTo((1 - crop.width) / 2)
    expect(crop.y).toBeCloseTo((1 - crop.height) / 2)
    expect(Math.max(crop.width, crop.height)).toBeCloseTo(1)
    expect((crop.width * image.width) / (crop.height * image.height)).toBeCloseTo(aspect)
  }
})

test('centered max crops preserve the displayed aspect for every rotation', () => {
  const crop = { x: 0.1, y: 0.2, width: 0.5, height: 0.3 }
  const replacement: TextureSource = {
    file_id: 'replacement.png' as TextureSource['file_id'],
    width: 1200,
    height: 700,
    crop: { x: 0, y: 0, width: 1, height: 1 },
  }
  const aspect = rotatedCropAspect(source, crop, 0)
  const next_crop = centeredMaxCrop(aspect, replacement)
  for (const rotation of [0, 90, 180, 270] as const) {
    expect(rotatedCropAspect(replacement, next_crop, rotation))
      .toBeCloseTo(rotatedCropAspect(source, crop, rotation))
  }
})

test('free rectangle edges resize their own side without moving the others', () => {
  const image = { ...source, width: 600, height: 900 }
  const frame = { x: 0.2, y: 0.2, width: 0.5, height: 0.4 }

  expectCrop(resizeFrame(frame, 'e', { x: 0.1, y: 0.2 }, image, false), {
    x: 0.2, y: 0.2, width: 0.6, height: 0.4,
  })
  expectCrop(resizeFrame(frame, 'w', { x: -0.1, y: 0.2 }, image, false), {
    x: 0.1, y: 0.2, width: 0.6, height: 0.4,
  })
  expectCrop(resizeFrame(frame, 'n', { x: 0.2, y: -0.1 }, image, false), {
    x: 0.2, y: 0.1, width: 0.5, height: 0.5,
  })
  expectCrop(resizeFrame(frame, 's', { x: 0.2, y: 0.1 }, image, false), {
    x: 0.2, y: 0.2, width: 0.5, height: 0.5,
  })
  expectCrop(resizeFrame(frame, 'w', { x: 1, y: 0 }, image, false), {
    x: 0.67, y: 0.2, width: 0.03, height: 0.4,
  })
  expectCrop(resizeFrame(frame, 's', { x: 0, y: -1 }, image, false), {
    x: 0.2, y: 0.2, width: 0.5, height: 0.03,
  })
})

test.each([[600, 1200], [1500, 800]])(
  'locked edge handles keep a square crop and anchor the opposite side in %i × %i',
  (width, height) => {
    const image = { ...source, width, height }
    const frame = initialCrop(image, 'square')
    for (const handle of CROP_EDGES) {
      for (const delta of [{ x: -0.4, y: 0.2 }, { x: 0, y: 0 }, { x: 0.2, y: -0.3 }, { x: 1, y: 1 }]) {
        const resized = resizeFrame(frame, handle, delta, image, true)
        expect(resized.width * width).toBeCloseTo(resized.height * height)
        expect(resized.x).toBeGreaterThanOrEqual(0)
        expect(resized.y).toBeGreaterThanOrEqual(0)
        expect(resized.x + resized.width).toBeLessThanOrEqual(1)
        expect(resized.y + resized.height).toBeLessThanOrEqual(1)
        expect(resized.width * width).toBeGreaterThanOrEqual(Math.min(width, height) * 0.05 - 1e-6)
      }
    }

    const right = resizeFrame(frame, 'e', { x: 0.04, y: 0 }, image, true)
    expect(right.x).toBeCloseTo(frame.x)
    expect(right.y + right.height / 2).toBeCloseTo(frame.y + frame.height / 2)
    expect(right.width).toBeGreaterThan(frame.width)

    const left = resizeFrame(frame, 'w', { x: -0.04, y: 0 }, image, true)
    expect(left.x + left.width).toBeCloseTo(frame.x + frame.width)
    expect(left.y + left.height / 2).toBeCloseTo(frame.y + frame.height / 2)
    expect(left.width).toBeGreaterThan(frame.width)

    const top = resizeFrame(frame, 'n', { x: 0, y: -0.04 }, image, true)
    expect(top.y + top.height).toBeCloseTo(frame.y + frame.height)
    expect(top.x + top.width / 2).toBeCloseTo(frame.x + frame.width / 2)
    expect(top.height).toBeGreaterThan(frame.height)

    const bottom = resizeFrame(frame, 's', { x: 0, y: 0.04 }, image, true)
    expect(bottom.y).toBeCloseTo(frame.y)
    expect(bottom.x + bottom.width / 2).toBeCloseTo(frame.x + frame.width / 2)
    expect(bottom.height).toBeGreaterThan(frame.height)
  },
)
