import type { FileID } from 'server/core/File'
import type { Item } from 'server/core/Item'

export const BOOK_TEXTURE_ATTRIBUTE = 'book_texture'
export const BOOKSHELF_TAG_NAME = 'status/Viewed'

export type BookDirection = 'ltr' | 'rtl'

export type BookCropRect = {
  x: number
  y: number
  width: number
  height: number
}

export type CompleteBookTexture = {
  version: 1
  mode: 'complete'
  direction: BookDirection
  composite_file_id: FileID
  source_file_ids: FileID[]
  center_x: number
  spine_width: number
  face_width: number
  image_width: number
  image_height: number
}

export type SpineNoBackTexture = {
  version: 1
  mode: 'spine-no-back'
  direction: BookDirection
  composite_file_id: FileID
  source_file_ids: FileID[]
  center_x: number
  spine_width: number
  face_width: number
  image_width: number
  image_height: number
  back_missing: true
}

export type NoSpineBookTexture = {
  version: 1
  mode: 'no-spine'
  direction: BookDirection
  front_file_id: FileID
  back_file_id: FileID | null
  image_width: number
  image_height: number
}

export type BookTextureConfig =
  | CompleteBookTexture
  | SpineNoBackTexture
  | NoSpineBookTexture

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isFileId(value: unknown): value is FileID {
  return typeof value === 'string' && value.length > 0
}

function isPositiveNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function isDirection(value: unknown): value is BookDirection {
  return value === 'ltr' || value === 'rtl'
}

export function parseBookTexture(value: unknown): BookTextureConfig | null {
  let parsed = value
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value) as unknown
    } catch {
      return null
    }
  }
  if (!isRecord(parsed) || parsed.version !== 1) {
    return null
  }
  if (
    !isDirection(parsed.direction) ||
    !isPositiveNumber(parsed.image_width) ||
    !isPositiveNumber(parsed.image_height)
  ) {
    return null
  }

  if (parsed.mode === 'no-spine') {
    if (
      !isFileId(parsed.front_file_id) ||
      !(parsed.back_file_id === null || isFileId(parsed.back_file_id))
    ) {
      return null
    }
    return {
      version: 1,
      mode: 'no-spine',
      direction: parsed.direction,
      front_file_id: parsed.front_file_id,
      back_file_id: parsed.back_file_id as FileID | null,
      image_width: parsed.image_width,
      image_height: parsed.image_height,
    }
  }

  if (
    (parsed.mode !== 'complete' && parsed.mode !== 'spine-no-back') ||
    !isFileId(parsed.composite_file_id) ||
    !Array.isArray(parsed.source_file_ids) ||
    !parsed.source_file_ids.every(isFileId) ||
    typeof parsed.center_x !== 'number' ||
    !Number.isFinite(parsed.center_x) ||
    !isPositiveNumber(parsed.spine_width) ||
    !isPositiveNumber(parsed.face_width)
  ) {
    return null
  }

  const base = {
    version: 1 as const,
    direction: parsed.direction,
    composite_file_id: parsed.composite_file_id,
    source_file_ids: parsed.source_file_ids as FileID[],
    center_x: parsed.center_x,
    spine_width: parsed.spine_width,
    face_width: parsed.face_width,
    image_width: parsed.image_width,
    image_height: parsed.image_height,
  }

  if (parsed.mode === 'spine-no-back') {
    return {
      ...base,
      mode: 'spine-no-back',
      back_missing: true,
    }
  }

  return {
    ...base,
    mode: 'complete',
  }
}

export function getBookTexture(item: Item): BookTextureConfig | null {
  return parseBookTexture(item.attributes[BOOK_TEXTURE_ATTRIBUTE])
}

export function hasBookTexture(item: Item): boolean {
  return getBookTexture(item) !== null
}

export function serializeBookTexture(config: BookTextureConfig): string {
  return JSON.stringify(config)
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}


export function getMissingBackPlaceholderWidth(
  source_width: number,
  face_width: number,
  _spine_width: number,
): number {
  const remaining_fraction = Math.max(0.01, 1 - face_width)
  return Math.max(
    1,
    Math.round(source_width * face_width / remaining_fraction),
  )
}

export function getTextureCropRects(config: BookTextureConfig): {
  front: BookCropRect | null
  spine: BookCropRect | null
  back: BookCropRect | null
} {
  if (config.mode === 'no-spine') {
    return {
      front: {
        x: 0,
        y: 0,
        width: config.image_width,
        height: config.image_height,
      },
      spine: null,
      back: config.back_file_id === null
        ? null
        : {
            x: 0,
            y: 0,
            width: config.image_width,
            height: config.image_height,
          },
    }
  }

  const center = clamp01(config.center_x)
  const spine_start = clamp01(center - config.spine_width / 2)
  const spine_end = clamp01(center + config.spine_width / 2)
  const image_width = config.image_width
  const image_height = config.image_height
  const face_width = config.face_width

  const left_start = clamp01(spine_start - face_width)
  const right_end = clamp01(spine_end + face_width)

  const left = {
    x: left_start * image_width,
    y: 0,
    width: (spine_start - left_start) * image_width,
    height: image_height,
  }
  const spine = {
    x: spine_start * image_width,
    y: 0,
    width: (spine_end - spine_start) * image_width,
    height: image_height,
  }
  const right = {
    x: spine_end * image_width,
    y: 0,
    width: (right_end - spine_end) * image_width,
    height: image_height,
  }

  if (config.direction === 'rtl') {
    return {
      front: left,
      spine,
      back: config.mode === 'spine-no-back' ? null : right,
    }
  }
  return {
    front: right,
    spine,
    back: config.mode === 'spine-no-back' ? null : left,
  }
}

export function getDirectionalRects(config: BookTextureConfig) {
  const rects = getTextureCropRects(config)
  return {
    ...rects,
    frontSide: config.direction === 'rtl' ? 'left' as const : 'right' as const,
  }
}
