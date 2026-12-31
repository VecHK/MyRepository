import sharp from 'sharp'

import {
  type BookCropParams,
  type BookDirection,
  type BookTextureConfigV2,
  type CompleteBookTextureV2,
  type NoSpineTextureV2,
  type SpineNoBackTextureV2,
  type TextureFileRef,
  BOOK_TEXTURE_SPREAD_SOURCE_COUNT,
  type TextureSource,
} from '../../shared/book-texture'
import { constructFileID, type FileID } from '../../shared/file-id'
import { getTextureCropRectsFromParams } from '../../shared/book-texture'
import {
  runSharpOperationDirectly,
  type SharpOperationRunner,
} from './sharp-operation'

const FACE_HEIGHT = 1440
const THUMB_SIZE = 480
const AVIF_OPTIONS = { quality: 60, effort: 8 }
const MIN_CROP_FRACTION = 0.001

export type BookTextureSourceInput = {
  file_id: FileID
  crop: {
    x: number
    y: number
    width: number
    height: number
  }
}

export type GenerateBookTextureInput = {
  mode: 'complete' | 'spine-no-back' | 'custom-spine' | 'no-spine'
  direction: BookDirection
  sources: BookTextureSourceInput[]
  crop?: BookCropParams
}

export type GenerateBookTextureOptions = {
  /** Observe each libvips pipeline used while generating a texture. */
  runSharpOperation?: SharpOperationRunner
}

export type GenerateBookTextureResult =
  | {
      mode: 'complete'
      sources: TextureSource[]
      assets: CompleteBookTextureV2['assets']
    }
  | {
      mode: 'spine-no-back'
      sources: TextureSource[]
      assets: SpineNoBackTextureV2['assets']
    }
  | {
      mode: 'custom-spine'
      sources: TextureSource[]
      assets: NoSpineTextureV2['assets']
    }
  | {
      mode: 'no-spine'
      sources: TextureSource[]
      assets: NoSpineTextureV2['assets']
    }

type FileStore = {
  getFilePath: (file_id: FileID) => string | Promise<string>
  getFileBytes?: (file_id: FileID) => Buffer | undefined | Promise<Buffer | undefined>
  requestFileNumber: () => Promise<number>
  saveFile: (file_id: FileID, buffer: Buffer) => Promise<void>
}

type ImageData = {
  data: Buffer
  width: number
  height: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function normalizeCrop(
  crop: BookTextureSourceInput['crop'],
): BookTextureSourceInput['crop'] {
  const x = clamp(crop.x, 0, 1)
  const y = clamp(crop.y, 0, 1)
  return {
    x,
    y,
    width: clamp(crop.width, MIN_CROP_FRACTION, 1 - x),
    height: clamp(crop.height, MIN_CROP_FRACTION, 1 - y),
  }
}

async function read_oriented_image(
  source: string | Buffer,
  runSharpOperation: SharpOperationRunner,
): Promise<ImageData> {
  return runSharpOperation(() => sharp(source)
    .rotate()
    .flatten({ background: '#FFFFFF' })
    .toBuffer({ resolveWithObject: true }))
    .then(result => ({
      data: result.data,
      width: result.info.width,
      height: result.info.height,
    }))
}

async function crop_image(
  image: ImageData,
  crop: BookTextureSourceInput['crop'],
  runSharpOperation: SharpOperationRunner,
): Promise<{ image: ImageData; crop: BookTextureSourceInput['crop'] }> {
  const normalized = normalizeCrop(crop)
  const left = Math.max(0, Math.floor(normalized.x * image.width))
  const top = Math.max(0, Math.floor(normalized.y * image.height))
  const width = Math.max(1, Math.min(
    image.width - left,
    Math.round(normalized.width * image.width),
  ))
  const height = Math.max(1, Math.min(
    image.height - top,
    Math.round(normalized.height * image.height),
  ))

  const result = await runSharpOperation(() => sharp(image.data)
    .extract({ left, top, width, height })
    .toBuffer({ resolveWithObject: true }))

  return {
    image: {
      data: result.data,
      width: result.info.width,
      height: result.info.height,
    },
    crop: {
      x: left / image.width,
      y: top / image.height,
      width: width / image.width,
      height: height / image.height,
    },
  }
}

async function resize_to_height(
  image: ImageData,
  height: number,
  runSharpOperation: SharpOperationRunner,
): Promise<ImageData> {
  if (image.height === height) {
    return image
  }
  const result = await runSharpOperation(() => sharp(image.data)
    .resize({ height })
    .toBuffer({ resolveWithObject: true }))
  return {
    data: result.data,
    width: result.info.width,
    height: result.info.height,
  }
}

async function stitch_images(
  images: ImageData[],
  runSharpOperation: SharpOperationRunner,
): Promise<ImageData> {
  const height = Math.max(...images.map(image => image.height))
  const resized = await Promise.all(images.map(image => (
    resize_to_height(image, height, runSharpOperation)
  )))
  const total_width = resized.reduce((sum, image) => sum + image.width, 0)
  let left = 0
  const composite = resized.map(image => {
    const placement = { input: image.data, left, top: 0 }
    left += image.width
    return placement
  })
  const result = await runSharpOperation(() => sharp({
      create: {
        width: total_width,
        height,
        channels: 3,
        background: '#FFFFFF',
      },
    })
    .composite(composite)
    .png()
    .toBuffer({ resolveWithObject: true }))
  return {
    data: result.data,
    width: result.info.width,
    height: result.info.height,
  }
}

async function crop_face(image: ImageData, rect: {
  x: number
  y: number
  width: number
  height: number
}, runSharpOperation: SharpOperationRunner): Promise<ImageData> {
  const left = clamp(Math.round(rect.x), 0, image.width - 1)
  const top = clamp(Math.round(rect.y), 0, image.height - 1)
  const width = Math.max(1, Math.min(image.width - left, Math.round(rect.width)))
  const height = Math.max(1, Math.min(image.height - top, Math.round(rect.height)))
  const result = await runSharpOperation(() => sharp(image.data)
    .extract({ left, top, width, height })
    .toBuffer({ resolveWithObject: true }))
  return {
    data: result.data,
    width: result.info.width,
    height: result.info.height,
  }
}

async function thumbnail_from(
  image: ImageData,
  runSharpOperation: SharpOperationRunner,
): Promise<ImageData> {
  const shortest = Math.min(image.width, image.height)
  const scale = Math.min(1, THUMB_SIZE / shortest)
  const width = Math.max(1, Math.round(image.width * scale))
  const height = Math.max(1, Math.round(image.height * scale))
  const result = await runSharpOperation(() => sharp(image.data)
    .resize(width, height)
    .avif(AVIF_OPTIONS)
    .toBuffer({ resolveWithObject: true }))
  return {
    data: result.data,
    width: result.info.width,
    height: result.info.height,
  }
}

async function face_from(
  image: ImageData,
  runSharpOperation: SharpOperationRunner,
): Promise<ImageData> {
  const scaled = await resize_to_height(image, FACE_HEIGHT, runSharpOperation)
  const result = await runSharpOperation(() => sharp(scaled.data)
    .avif(AVIF_OPTIONS)
    .toBuffer({ resolveWithObject: true }))
  return {
    data: result.data,
    width: result.info.width,
    height: result.info.height,
  }
}

async function save_image(
  store: FileStore,
  image: ImageData,
): Promise<TextureFileRef> {
  const file_id = constructFileID(await store.requestFileNumber(), 'avif')
  await store.saveFile(file_id, image.data)
  return {
    file_id,
    width: image.width,
    height: image.height,
  }
}

async function load_source_data(
  store: FileStore,
  sources: BookTextureSourceInput[],
  runSharpOperation: SharpOperationRunner,
): Promise<{
  sources: TextureSource[]
  images: ImageData[]
}> {
  const loaded_sources: TextureSource[] = []
  const images: ImageData[] = []
  for (const source of sources) {
    const bytes = await store.getFileBytes?.(source.file_id)
    const oriented = await read_oriented_image(
      bytes ?? await store.getFilePath(source.file_id),
      runSharpOperation,
    )
    const cropped = await crop_image(oriented, source.crop, runSharpOperation)
    loaded_sources.push({
      file_id: source.file_id,
      width: oriented.width,
      height: oriented.height,
      crop: cropped.crop,
    })
    images.push(cropped.image)
  }
  return { sources: loaded_sources, images }
}

async function generate_complete(
  store: FileStore,
  sources: BookTextureSourceInput[],
  crop: BookCropParams,
  direction: BookDirection,
  missing_back: boolean,
  runSharpOperation: SharpOperationRunner,
): Promise<GenerateBookTextureResult> {
  const loaded = await load_source_data(store, sources, runSharpOperation)
  const loaded_sources = loaded.sources
  const stitched = await stitch_images(loaded.images, runSharpOperation)
  const rects = getTextureCropRectsFromParams(
    crop,
    stitched.width,
    stitched.height,
    direction,
  )
  if (rects.spine === null || rects.front === null) {
    throw new Error('书的裁剪区域无效')
  }

  const front_image = await crop_face(stitched, rects.front, runSharpOperation)
  const spine_image = await crop_face(stitched, rects.spine, runSharpOperation)

  if (missing_back) {
    const [front, spine, front_thumb] = await Promise.all([
      face_from(front_image, runSharpOperation).then(image => save_image(store, image)),
      face_from(spine_image, runSharpOperation).then(image => save_image(store, image)),
      thumbnail_from(front_image, runSharpOperation).then(image => save_image(store, image)),
    ])
    return {
      mode: 'spine-no-back',
      sources: loaded_sources,
      assets: {
        faces: { front, spine },
        thumbs: { front: front_thumb },
      },
    }
  }

  if (rects.back === null) {
    throw new Error('背面裁剪区域无效')
  }
  const back_image = await crop_face(stitched, rects.back, runSharpOperation)
  const [front_face, spine_face, back_face, front_thumb, back_thumb] = await Promise.all([
    face_from(front_image, runSharpOperation).then(image => save_image(store, image)),
    face_from(spine_image, runSharpOperation).then(image => save_image(store, image)),
    face_from(back_image, runSharpOperation).then(image => save_image(store, image)),
    thumbnail_from(front_image, runSharpOperation).then(image => save_image(store, image)),
    thumbnail_from(back_image, runSharpOperation).then(image => save_image(store, image)),
  ])

  const left = direction === 'rtl' ? front_face : back_face
  const right = direction === 'rtl' ? back_face : front_face
  const left_thumb = direction === 'rtl' ? front_thumb : back_thumb
  const right_thumb = direction === 'rtl' ? back_thumb : front_thumb

  return {
    mode: 'complete',
    sources: loaded_sources,
    assets: {
      faces: { left, spine: spine_face, right },
      thumbs: { left: left_thumb, right: right_thumb },
    },
  }
}

async function generate_no_spine(
  store: FileStore,
  mode: 'custom-spine' | 'no-spine',
  sources: BookTextureSourceInput[],
  direction: BookDirection,
  runSharpOperation: SharpOperationRunner,
): Promise<GenerateBookTextureResult> {
  const mode_label = mode === 'custom-spine' ? '自定义书脊时' : '没有书脊时'
  const loaded = await load_source_data(store, sources, runSharpOperation)
  const loaded_sources = loaded.sources
  const images = loaded.images
  const faces = await Promise.all(images.map(image => (
    face_from(image, runSharpOperation).then(data => save_image(store, data))
  )))

  if (faces.length === 1) {
    const front = faces[0]
    const thumb = await save_image(store, await thumbnail_from(images[0], runSharpOperation))
    return {
      mode,
      sources: loaded_sources,
      assets: {
        kind: 'single',
        faces: { front },
        thumbs: { front: thumb },
      },
    }
  }
  if (faces.length !== BOOK_TEXTURE_SPREAD_SOURCE_COUNT) {
    throw new Error(`${mode_label}只能选择 1 张或 2 张图片`)
  }

  const left = faces[0]
  const right = faces[1]
  const [left_thumb, right_thumb] = await Promise.all([
    thumbnail_from(images[0], runSharpOperation).then(image => save_image(store, image)),
    thumbnail_from(images[1], runSharpOperation).then(image => save_image(store, image)),
  ])
  void direction
  return {
    mode,
    sources: loaded_sources,
    assets: {
      kind: 'spread',
      faces: { left, right },
      thumbs: { left: left_thumb, right: right_thumb },
    },
  }
}

export async function generateBookTexture(
  store: FileStore,
  input: GenerateBookTextureInput,
  options: GenerateBookTextureOptions = {},
): Promise<GenerateBookTextureResult> {
  const runSharpOperation = options.runSharpOperation ?? runSharpOperationDirectly
  if (input.sources.length === 0) {
    throw new Error('至少需要一张图片')
  }

  if (input.mode === 'no-spine' || input.mode === 'custom-spine') {
    const mode_label = input.mode === 'custom-spine' ? '自定义书脊时' : '没有书脊时'
    if (input.sources.length > BOOK_TEXTURE_SPREAD_SOURCE_COUNT) {
      throw new Error(`${mode_label}只能选择 1 张或 2 张图片`)
    }
    return generate_no_spine(store, input.mode, input.sources, input.direction, runSharpOperation)
  }

  if (input.crop === undefined) {
    throw new Error('缺少书的裁剪参数')
  }
  return generate_complete(
    store,
    input.sources,
    input.crop,
    input.direction,
    input.mode === 'spine-no-back',
    runSharpOperation,
  )
}

export async function generateBookTextureAssets(
  store: FileStore,
  input: GenerateBookTextureInput,
  options: GenerateBookTextureOptions = {},
): Promise<GenerateBookTextureResult> {
  return generateBookTexture(store, input, options)
}

export type { BookTextureConfigV2 }
