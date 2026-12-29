import type { FileID } from './file-id'
import type { Attributes } from './attributes'

/** Only `attributes` is read; both the v2 Item and the v3 ItemView satisfy this. */
type BookTextureItem = { attributes: Attributes }

export const BOOK_TEXTURE_ATTRIBUTE = 'book_texture'
export const BOOK_TEXTURE_CONFIG_VERSION = 2 as const
export const BOOK_TEXTURE_SPREAD_SOURCE_COUNT = 2

export type BookDirection = 'rtl' | 'ltr'

export type BookCropRect = {
  x: number
  y: number
  width: number
  height: number
}

export type TextureFileRef = {
  file_id: FileID
  width: number
  height: number
}

export type NormalizedCrop = {
  x: number
  y: number
  width: number
  height: number
}

export type TextureSource = {
  file_id: FileID
  width: number
  height: number
  crop: NormalizedCrop
}

export type BookCropParams = {
  center_x: number
  spine_width: number
  face_width: number
}

export type CompleteBookTextureV2 = {
  version: typeof BOOK_TEXTURE_CONFIG_VERSION
  mode: 'complete'
  sources: TextureSource[]
  crop: BookCropParams
  assets: {
    faces: {
      left: TextureFileRef
      spine: TextureFileRef
      right: TextureFileRef
    }
    thumbs: {
      left: TextureFileRef
      right: TextureFileRef
    }
  }
}

export type SpineNoBackTextureV2 = {
  version: typeof BOOK_TEXTURE_CONFIG_VERSION
  mode: 'spine-no-back'
  sources: TextureSource[]
  crop: BookCropParams
  assets: {
    faces: {
      front: TextureFileRef
      spine: TextureFileRef
    }
    thumbs: {
      front: TextureFileRef
    }
  }
  back_missing: true
}

export const SPINE_DESIGN_MIN_WIDTH = 24
export const SPINE_DESIGN_MAX_WIDTH = 80

export type SpineClipShape = 'circle' | 'square' | 'rect'
export type SpineImageRotation = 0 | 90 | 180 | 270

// Centres are fractions of the spine; font size and thickness use the 480px reference height.
export type SpineLayer = { x: number; y: number } & (
  | { kind: 'text'; text: string; size: number; color: string; vertical: boolean; bold: boolean }
  | {
    kind: 'image'
    source: TextureSource
    width: number
    clip_shape?: SpineClipShape
    rotation?: SpineImageRotation
  }
)

export type SpineImageLayer = Extract<SpineLayer, { kind: 'image' }>

export type SpineDesign = {
  thickness: number
  background: string
  mark_color?: string
  /** Omit the MR mark from the top reserved area and release that area to layers. */
  hide_mr_logo?: boolean
  /** Omit the ItemID from the bottom reserved area and release that area to layers. */
  hide_item_id?: boolean
  layers: SpineLayer[]
}

export type CoverOnlyAssetsV2 = {
  kind: 'single'
  faces: { front: TextureFileRef }
  thumbs: { front: TextureFileRef }
} | {
  kind: 'spread'
  faces: {
    left: TextureFileRef
    right: TextureFileRef
  }
  thumbs: {
    left: TextureFileRef
    right: TextureFileRef
  }
}

export type CustomSpineTextureV2 = {
  version: typeof BOOK_TEXTURE_CONFIG_VERSION
  mode: 'custom-spine'
  spine_design: SpineDesign
  sources: [TextureSource] | [TextureSource, TextureSource]
  assets: CoverOnlyAssetsV2
}

export type NoSpineTextureV2 = {
  version: typeof BOOK_TEXTURE_CONFIG_VERSION
  mode: 'no-spine'
  sources: [TextureSource] | [TextureSource, TextureSource]
  assets: CoverOnlyAssetsV2
}

export type BookTextureConfigV2 =
  | CompleteBookTextureV2
  | SpineNoBackTextureV2
  | CustomSpineTextureV2
  | NoSpineTextureV2

export type CompleteBookTexture = {
  version: 1
  mode: 'complete'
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
  front_file_id: FileID
  back_file_id: FileID | null
  image_width: number
  image_height: number
}

export type LegacyBookTextureConfig =
  | CompleteBookTexture
  | SpineNoBackTexture
  | NoSpineBookTexture

export type BookTextureConfig =
  | BookTextureConfigV2
  | LegacyBookTextureConfig

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isFileId(value: unknown): value is FileID {
  return typeof value === 'string' && value.length > 0
}

function isPositiveNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function isTextureFileRef(value: unknown): value is TextureFileRef {
  return isRecord(value) &&
    isFileId(value.file_id) &&
    isPositiveNumber(value.width) &&
    isPositiveNumber(value.height)
}

function isTextureSource(value: unknown): value is TextureSource {
  return isRecord(value) &&
    isFileId(value.file_id) &&
    isPositiveNumber(value.width) &&
    isPositiveNumber(value.height) &&
    isRecord(value.crop) &&
    isNonNegativeNumber(value.crop.x) &&
    isNonNegativeNumber(value.crop.y) &&
    isPositiveNumber(value.crop.width) &&
    isPositiveNumber(value.crop.height)
}

function isSpineColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[\da-f]{6}$/i.test(value)
}

function isSpineLayer(value: unknown): value is SpineLayer {
  if (!isRecord(value) || !isNonNegativeNumber(value.x) || value.x > 1 ||
      !isNonNegativeNumber(value.y) || value.y > 1) return false
  if (value.kind === 'text') {
    return typeof value.text === 'string' && isSpineColor(value.color) &&
      typeof value.vertical === 'boolean' && typeof value.bold === 'boolean' &&
      isPositiveNumber(value.size) && value.size <= SPINE_DESIGN_MAX_WIDTH
  }
  if (value.kind !== 'image' || !isTextureSource(value.source)) return false
  if (value.source.file_id.startsWith('blob:')) return false
  const shape = value.clip_shape
  if (shape !== undefined && shape !== 'circle' && shape !== 'square' && shape !== 'rect') return false
  const rotation = value.rotation
  if (rotation !== undefined && rotation !== 0 && rotation !== 90 && rotation !== 180 && rotation !== 270) {
    return false
  }
  const { crop } = value.source
  return isPositiveNumber(value.width) && value.width <= 1 &&
    crop.x + crop.width <= 1.000001 && crop.y + crop.height <= 1.000001
}

function isSpineDesign(value: unknown): value is SpineDesign {
  return isRecord(value) && isSpineColor(value.background) &&
    (value.mark_color === undefined || isSpineColor(value.mark_color)) &&
    (value.hide_mr_logo === undefined || typeof value.hide_mr_logo === 'boolean') &&
    (value.hide_item_id === undefined || typeof value.hide_item_id === 'boolean') &&
    isPositiveNumber(value.thickness) && value.thickness >= SPINE_DESIGN_MIN_WIDTH &&
    value.thickness <= SPINE_DESIGN_MAX_WIDTH && Array.isArray(value.layers) &&
    value.layers.every(isSpineLayer)
}

function isCropParams(value: unknown): value is BookCropParams {
  return isRecord(value) &&
    isNonNegativeNumber(value.center_x) &&
    value.center_x <= 1 &&
    isPositiveNumber(value.spine_width) &&
    isPositiveNumber(value.face_width)
}

function parseV2(value: Record<string, unknown>): BookTextureConfigV2 | null {
  if (value.version !== BOOK_TEXTURE_CONFIG_VERSION) {
    return null
  }
  if (!Array.isArray(value.sources) || !value.sources.every(isTextureSource)) {
    return null
  }
  const sources = value.sources as TextureSource[]
  if (sources.length === 0) {
    return null
  }

  if (value.mode === 'complete' || value.mode === 'spine-no-back') {
    if (!isCropParams(value.crop) || !isRecord(value.assets)) {
      return null
    }
    const assets = value.assets
    if (!isRecord(assets.faces) || !isRecord(assets.thumbs)) {
      return null
    }
    if (value.mode === 'complete') {
      if (
        !isTextureFileRef(assets.faces.left) ||
        !isTextureFileRef(assets.faces.spine) ||
        !isTextureFileRef(assets.faces.right) ||
        !isTextureFileRef(assets.thumbs.left) ||
        !isTextureFileRef(assets.thumbs.right)
      ) {
        return null
      }
      return {
        version: BOOK_TEXTURE_CONFIG_VERSION,
        mode: 'complete',
        sources,
        crop: value.crop,
        assets: {
          faces: {
            left: assets.faces.left,
            spine: assets.faces.spine,
            right: assets.faces.right,
          },
          thumbs: {
            left: assets.thumbs.left,
            right: assets.thumbs.right,
          },
        },
      }
    }
    if (
      value.back_missing !== true ||
      !isTextureFileRef(assets.faces.front) ||
      !isTextureFileRef(assets.faces.spine) ||
      !isTextureFileRef(assets.thumbs.front)
    ) {
      return null
    }
    return {
      version: BOOK_TEXTURE_CONFIG_VERSION,
      mode: 'spine-no-back',
      sources,
      crop: value.crop,
      assets: {
        faces: {
          front: assets.faces.front,
          spine: assets.faces.spine,
        },
        thumbs: {
          front: assets.thumbs.front,
        },
      },
      back_missing: true,
    }
  }

  if (value.mode === 'custom-spine' || value.mode === 'no-spine') {
    if (!isRecord(value.assets)) {
      return null
    }
    const raw_design = value.spine_design
    if (value.mode === 'custom-spine' && !isSpineDesign(raw_design)) {
      return null
    }
    if (value.mode === 'no-spine' && raw_design !== undefined && !isSpineDesign(raw_design)) {
      return null
    }
    const design = raw_design as SpineDesign | undefined
    const raw_assets = value.assets
    let assets: CoverOnlyAssetsV2 | null = null
    if (raw_assets.kind === 'single') {
      if (
        sources.length !== 1 ||
        !isRecord(raw_assets.faces) ||
        !isRecord(raw_assets.thumbs) ||
        !isTextureFileRef(raw_assets.faces.front) ||
        !isTextureFileRef(raw_assets.thumbs.front)
      ) {
        return null
      }
      assets = {
        kind: 'single',
        faces: { front: raw_assets.faces.front },
        thumbs: { front: raw_assets.thumbs.front },
      }
    } else if (raw_assets.kind === 'spread') {
      if (
        sources.length !== BOOK_TEXTURE_SPREAD_SOURCE_COUNT ||
        !isRecord(raw_assets.faces) ||
        !isRecord(raw_assets.thumbs) ||
        !isTextureFileRef(raw_assets.faces.left) ||
        !isTextureFileRef(raw_assets.faces.right) ||
        !isTextureFileRef(raw_assets.thumbs.left) ||
        !isTextureFileRef(raw_assets.thumbs.right)
      ) {
        return null
      }
      assets = {
        kind: 'spread',
        faces: {
          left: raw_assets.faces.left,
          right: raw_assets.faces.right,
        },
        thumbs: {
          left: raw_assets.thumbs.left,
          right: raw_assets.thumbs.right,
        },
      }
    }
    if (assets === null) {
      return null
    }
    const normalized_sources: [TextureSource] | [TextureSource, TextureSource] =
      assets.kind === 'single' ? [sources[0]] : [sources[0], sources[1]]
    if (design !== undefined) {
      return {
        version: BOOK_TEXTURE_CONFIG_VERSION,
        mode: 'custom-spine',
        spine_design: design,
        sources: normalized_sources,
        assets,
      }
    }
    return {
      version: BOOK_TEXTURE_CONFIG_VERSION,
      mode: 'no-spine',
      sources: normalized_sources,
      assets,
    }
  }
  return null
}

function parseV1(value: Record<string, unknown>): LegacyBookTextureConfig | null {
  if (
    value.version !== 1 ||
    !isPositiveNumber(value.image_width) ||
    !isPositiveNumber(value.image_height)
  ) {
    return null
  }

  if (value.mode === 'no-spine') {
    if (
      !isFileId(value.front_file_id) ||
      !(value.back_file_id === null || isFileId(value.back_file_id))
    ) {
      return null
    }
    return {
      version: 1,
      mode: 'no-spine',
      front_file_id: value.front_file_id,
      back_file_id: value.back_file_id as FileID | null,
      image_width: value.image_width,
      image_height: value.image_height,
    }
  }

  if (
    (value.mode !== 'complete' && value.mode !== 'spine-no-back') ||
    !isFileId(value.composite_file_id) ||
    !Array.isArray(value.source_file_ids) ||
    !value.source_file_ids.every(isFileId) ||
    typeof value.center_x !== 'number' ||
    !Number.isFinite(value.center_x) ||
    !isPositiveNumber(value.spine_width) ||
    !isPositiveNumber(value.face_width)
  ) {
    return null
  }

  const base = {
    version: 1 as const,
    composite_file_id: value.composite_file_id,
    source_file_ids: value.source_file_ids as FileID[],
    center_x: value.center_x,
    spine_width: value.spine_width,
    face_width: value.face_width,
    image_width: value.image_width,
    image_height: value.image_height,
  }

  if (value.mode === 'spine-no-back') {
    return { ...base, mode: 'spine-no-back', back_missing: true }
  }
  return { ...base, mode: 'complete' }
}

export function parseBookTexture(value: unknown): BookTextureConfig | null {
  let parsed = value
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed) as unknown
    } catch {
      return null
    }
  }
  if (!isRecord(parsed)) {
    return null
  }
  if (parsed.version === BOOK_TEXTURE_CONFIG_VERSION) {
    return parseV2(parsed)
  }
  if (parsed.version === 1) {
    return parseV1(parsed)
  }
  return null
}

export function getBookTexture(item: BookTextureItem): BookTextureConfig | null {
  return parseBookTexture(item.attributes[BOOK_TEXTURE_ATTRIBUTE])
}

export function hasBookTexture(item: BookTextureItem): boolean {
  return getBookTexture(item) !== null
}

export function isBookTextureV2(
  config: BookTextureConfig | null,
): config is BookTextureConfigV2 {
  return config !== null && config.version === BOOK_TEXTURE_CONFIG_VERSION
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

export function getTextureCropRectsFromParams(
  params: BookCropParams,
  image_width: number,
  image_height: number,
  direction: BookDirection,
): {
  front: BookCropRect | null
  spine: BookCropRect | null
  back: BookCropRect | null
} {
  const center = clamp01(params.center_x)
  const spine_start = clamp01(center - params.spine_width / 2)
  const spine_end = clamp01(center + params.spine_width / 2)
  const face_width = params.face_width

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

  if (direction === 'rtl') {
    return { front: left, spine, back: right }
  }
  return { front: right, spine, back: left }
}

export function getTextureCropRects(
  config: BookTextureConfig,
  direction: BookDirection,
) {
  if (config.version === BOOK_TEXTURE_CONFIG_VERSION) {
    throw new Error('v2 book texture no longer contains composite crop parameters')
  }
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
  const rects = getTextureCropRectsFromParams(config, config.image_width, config.image_height, direction)
  return config.mode === 'spine-no-back'
    ? { ...rects, back: null }
    : rects
}

export function getBookFaces(
  config: BookTextureConfigV2,
  direction: BookDirection,
): {
  front: TextureFileRef | null
  back: TextureFileRef | null
  spine: TextureFileRef | null
} {
  if (config.mode === 'complete') {
    const front = direction === 'rtl' ? config.assets.faces.left : config.assets.faces.right
    const back = direction === 'rtl' ? config.assets.faces.right : config.assets.faces.left
    return { front, back, spine: config.assets.faces.spine }
  }
  if (config.mode === 'spine-no-back') {
    return {
      front: config.assets.faces.front,
      back: null,
      spine: config.assets.faces.spine,
    }
  }
  if (config.assets.kind === 'single') {
    return {
      front: config.assets.faces.front,
      back: null,
      spine: null,
    }
  }
  const front = direction === 'rtl' ? config.assets.faces.left : config.assets.faces.right
  const back = direction === 'rtl' ? config.assets.faces.right : config.assets.faces.left
  return { front, back, spine: null }
}

export function getBookFrontThumb(
  config: BookTextureConfigV2,
  direction: BookDirection,
): TextureFileRef {
  if (config.mode === 'complete') {
    return direction === 'rtl' ? config.assets.thumbs.left : config.assets.thumbs.right
  }
  if (config.mode === 'spine-no-back') {
    return config.assets.thumbs.front
  }
  if (config.assets.kind === 'single') {
    return config.assets.thumbs.front
  }
  return direction === 'rtl' ? config.assets.thumbs.left : config.assets.thumbs.right
}

export function collectBookTextureFileIds(config: BookTextureConfig): FileID[] {
  if (config.version === 1) {
    if (config.mode === 'no-spine') {
      return [
        config.front_file_id,
        ...(config.back_file_id === null ? [] : [config.back_file_id]),
      ]
    }
    return [config.composite_file_id, ...config.source_file_ids]
  }

  const ids: FileID[] = config.sources.map(source => source.file_id)
  if (config.mode === 'custom-spine') {
    for (const layer of config.spine_design.layers) {
      if (layer.kind === 'image') ids.push(layer.source.file_id)
    }
  }
  if (config.mode === 'complete') {
    ids.push(
      config.assets.faces.left.file_id,
      config.assets.faces.spine.file_id,
      config.assets.faces.right.file_id,
      config.assets.thumbs.left.file_id,
      config.assets.thumbs.right.file_id,
    )
  } else if (config.mode === 'spine-no-back') {
    ids.push(
      config.assets.faces.front.file_id,
      config.assets.faces.spine.file_id,
      config.assets.thumbs.front.file_id,
    )
  } else if (config.assets.kind === 'single') {
    ids.push(config.assets.faces.front.file_id, config.assets.thumbs.front.file_id)
  } else {
    ids.push(
      config.assets.faces.left.file_id,
      config.assets.faces.right.file_id,
      config.assets.thumbs.left.file_id,
      config.assets.thumbs.right.file_id,
    )
  }
  return ids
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

export function getDirectionalRects(
  config: BookTextureConfig,
  direction: BookDirection,
) {
  const rects = getTextureCropRects(config, direction)
  return {
    ...rects,
    frontSide: direction === 'rtl' ? 'left' as const : 'right' as const,
  }
}
