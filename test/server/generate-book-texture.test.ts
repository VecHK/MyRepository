import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'

import { generateBookTexture } from '../../src/server/utils/generate-book-texture'
import type { FileID } from '../../src/server/legacy/core/File'

type Store = Parameters<typeof generateBookTexture>[0]

async function make_store(): Promise<{
  dir: string
  store: Store
  add_image: (name: string, color: string) => Promise<FileID>
}> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'book-texture-'))
  let next = 0
  const files = new Map<FileID, string>()

  const store: Store = {
    getFilePath: (file_id) => {
      const file_path = files.get(file_id)
      if (file_path === undefined) {
        throw new Error(`missing file ${file_id}`)
      }
      return file_path
    },
    requestFileNumber: async () => next++,
    saveFile: async (file_id, buffer) => {
      const file_path = path.join(dir, 'files', file_id)
      await fs.mkdir(path.dirname(file_path), { recursive: true })
      await fs.writeFile(file_path, buffer)
      files.set(file_id, file_path)
    },
  }

  return {
    dir,
    store,
    async add_image(name: string, color: string) {
      const file_id = name as FileID
      const file_path = path.join(dir, 'source', name)
      await fs.mkdir(path.dirname(file_path), { recursive: true })
      await sharp({
        create: {
          width: 600,
          height: 800,
          channels: 3,
          background: color,
        },
      }).jpeg().toFile(file_path)
      files.set(file_id, file_path)
      return file_id
    },
  }
}

const full_crop = { x: 0, y: 0, width: 1, height: 1 }

test('generates five complete avif assets with the requested sizes', async () => {
  const { store, add_image } = await make_store()
  const left = await add_image('left.jpg', '#d94b4b')
  const right = await add_image('right.jpg', '#2f6fb0')

  const result = await generateBookTexture(store, {
    mode: 'complete',
    direction: 'rtl',
    sources: [
      { file_id: left, crop: full_crop },
      { file_id: right, crop: full_crop },
    ],
    crop: { center_x: 0.5, spine_width: 0.08, face_width: 0.42 },
  })

  expect(result.mode).toBe('complete')
  if (result.mode !== 'complete') return
  const faces = [
    result.assets.faces.left,
    result.assets.faces.spine,
    result.assets.faces.right,
  ]
  for (const file of faces) {
    expect(file.height).toBe(1440)
    await expect(fs.stat(store.getFilePath(file.file_id)))
      .resolves
      .toBeTruthy()
  }
  for (const thumb of [result.assets.thumbs.left, result.assets.thumbs.right]) {
    expect(Math.min(thumb.width, thumb.height)).toBeLessThanOrEqual(480)
  }
  expect(result.sources.map(source => source.width)).toEqual([600, 600])
  expect(result.sources.map(source => source.height)).toEqual([800, 800])
}, 30000)

test('applies per-source crops before stitching', async () => {
  const { store, add_image } = await make_store()
  const source = await add_image('cropped.jpg', '#333333')
  const result = await generateBookTexture(store, {
    mode: 'complete',
    direction: 'rtl',
    sources: [{
      file_id: source,
      crop: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
    }, {
      file_id: source,
      crop: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
    }],
    crop: { center_x: 0.5, spine_width: 0.08, face_width: 0.42 },
  })
  expect(result.mode).toBe('complete')
  if (result.mode !== 'complete') return
  expect(result.sources[0].width).toBe(600)
  expect(result.sources[0].height).toBe(800)
  expect(result.sources[0].crop.x).toBeCloseTo(0.25, 2)
  expect(result.sources[0].crop.width).toBeCloseTo(0.5, 2)
  expect(result.assets.faces.left.height).toBe(1440)
}, 30000)

test('generates front and spine for missing back', async () => {
  const { store, add_image } = await make_store()
  const source = await add_image('source.jpg', '#4b8b4b')
  const result = await generateBookTexture(store, {
    mode: 'spine-no-back',
    direction: 'ltr',
    sources: [{ file_id: source, crop: full_crop }],
    crop: { center_x: 0.5, spine_width: 0.08, face_width: 0.42 },
  })
  expect(result.mode).toBe('spine-no-back')
  if (result.mode !== 'spine-no-back') return
  expect(result.assets.faces.front.height).toBe(1440)
  expect(result.assets.faces.front.width).toBeGreaterThan(0)
  expect(result.assets.faces.spine.height).toBe(1440)
  expect(Math.min(
    result.assets.thumbs.front.width,
    result.assets.thumbs.front.height,
  )).toBeLessThanOrEqual(480)
}, 30000)

test('no-spine single and spread generate the expected face sets', async () => {
  const { store, add_image } = await make_store()
  const front = await add_image('front.jpg', '#b0b0b0')
  const back = await add_image('back.jpg', '#333333')

  const single = await generateBookTexture(store, {
    mode: 'no-spine',
    direction: 'rtl',
    sources: [{ file_id: front, crop: full_crop }],
  })
  expect(single.mode).toBe('no-spine')
  if (single.mode !== 'no-spine') return
  expect(single.assets.kind).toBe('single')

  const spread = await generateBookTexture(store, {
    mode: 'no-spine',
    direction: 'ltr',
    sources: [
      { file_id: front, crop: full_crop },
      { file_id: back, crop: full_crop },
    ],
  })
  expect(spread.mode).toBe('no-spine')
  if (spread.mode !== 'no-spine') return
  expect(spread.assets.kind).toBe('spread')

  const custom_single = await generateBookTexture(store, {
    mode: 'custom-spine',
    direction: 'rtl',
    sources: [{ file_id: front, crop: full_crop }],
  })
  expect(custom_single.mode).toBe('custom-spine')
  if (custom_single.mode !== 'custom-spine') return
  expect(custom_single.assets.kind).toBe('single')

  const custom_spread = await generateBookTexture(store, {
    mode: 'custom-spine',
    direction: 'ltr',
    sources: [
      { file_id: front, crop: full_crop },
      { file_id: back, crop: full_crop },
    ],
  })
  expect(custom_spread.mode).toBe('custom-spine')
  if (custom_spread.mode !== 'custom-spine') return
  expect(custom_spread.assets.kind).toBe('spread')

  await expect(generateBookTexture(store, {
    mode: 'custom-spine',
    direction: 'rtl',
    sources: [
      { file_id: front, crop: full_crop },
      { file_id: back, crop: full_crop },
      { file_id: front, crop: full_crop },
    ],
  })).rejects.toThrow('1 张或 2 张图片')
}, 30000)
