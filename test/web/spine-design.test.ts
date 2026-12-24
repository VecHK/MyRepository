import {
  collectBookTextureFileIds, parseBookTexture, type TextureSource,
} from '../../src/shared/book-texture'
import { bookThickness, getSpineDesign } from '../../src/web/views/Bookshelf/book-geometry'
import {
  defaultSpine, imageLayer, layerBox, moveLayer, scaleLayer, SPINE_HEADER, SPINE_CONTENT_BOTTOM,
} from '../../src/web/views/Bookshelf/spine-layout'
import {
  fitView, frameCenter, initialCrop, moveFrame, resizeFrame, sourceCrop, squareFrame, transformImage,
} from '../../src/web/views/Bookshelf/spine-crop'

const source: TextureSource = {
  file_id: 'illustration.png' as TextureSource['file_id'], width: 600, height: 900,
  crop: { x: 0.25, y: 0.1, width: 0.5, height: 0.8 },
}
const cover = { ...source, file_id: 'cover.png' }
const design = defaultSpine('银河书店')
design.thickness = 30
design.layers.push(imageLayer(source, 0))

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
