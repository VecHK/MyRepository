import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import sharp from 'sharp'
import { afterAll, beforeAll, expect, test } from 'vitest'

import { create_local_sharp_image_service } from '../../../src/server/image-processing/local-service'

let tmpdir: string
let source_a: string
let source_b: string

beforeAll(async () => {
  tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-local-image-service-'))
  source_a = path.join(tmpdir, 'a.png')
  source_b = path.join(tmpdir, 'b.png')
  await sharp({ create: { width: 120, height: 160, channels: 3, background: '#336699' } })
    .png()
    .toFile(source_a)
  await sharp({ create: { width: 140, height: 180, channels: 3, background: '#996633' } })
    .png()
    .toFile(source_b)
})

afterAll(async () => {
  await fs.rm(tmpdir, { recursive: true, force: true })
})

test('renders a thumbnail with the existing target constraints', async () => {
  const calls: number[] = []
  const service = create_local_sharp_image_service({
    runSharpOperation: async operation => {
      calls.push(1)
      return operation()
    },
  })

  const rendered = await service.render_thumbnail({
    source_path: source_a,
    source_width: 120,
    source_height: 160,
    size: 384,
  })
  const meta = await sharp(rendered.data).metadata()

  expect(calls).toHaveLength(1)
  expect(rendered).toMatchObject({ width: 120, height: 160 })
  expect(meta.format).toBe('heif')
  expect(meta.compression).toBe('av1')
})

test('a two-image book texture reports each low-level Sharp pipeline and overlapping calls', async () => {
  let calls = 0
  let active = 0
  let max_active = 0
  const service = create_local_sharp_image_service({
    runSharpOperation: async operation => {
      calls += 1
      active += 1
      max_active = Math.max(max_active, active)
      try {
        return await operation()
      } finally {
        active -= 1
      }
    },
  })

  const rendered = await service.render_book_texture({
    mode: 'no-spine',
    direction: 'ltr',
    sources: [
      {
        file_id: 'a',
        source_path: source_a,
        crop: { x: 0, y: 0, width: 1, height: 1 },
      },
      {
        file_id: 'b',
        source_path: source_b,
        crop: { x: 0, y: 0, width: 1, height: 1 },
      },
    ],
  })

  expect(rendered.result.assets.kind).toBe('spread')
  expect(rendered.files).toHaveLength(4)
  // Two source reads/crops, two concurrent faces (resize + encode each), and
  // two concurrent thumbnails: every underlying pipeline is observed.
  expect(calls).toBe(10)
  expect(max_active).toBeGreaterThanOrEqual(2)
  expect(active).toBe(0)
  for (const file of rendered.files) {
    expect(file.data.length).toBeGreaterThan(0)
    expect(file.width).toBeGreaterThan(0)
    expect(file.height).toBeGreaterThan(0)
  }
})
