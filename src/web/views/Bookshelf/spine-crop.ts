import type {
  NormalizedCrop, SpineClipShape, SpineImageRotation, TextureSource,
} from './book-texture'

export type Point = { x: number; y: number }
export type CropCorner = 'nw' | 'ne' | 'sw' | 'se'
export type CropEdge = 'n' | 'e' | 's' | 'w'
export type CropHandle = CropCorner | CropEdge
type Size = { width: number; height: number }

export const CROP_CORNERS = ['nw', 'ne', 'sw', 'se'] as const
export const CROP_EDGES = ['n', 'e', 's', 'w'] as const

const MIN_FRAME_SIZE = 0.03
const MIN_LOCKED_SIDE_FRACTION = 0.05

// Frame and image origin are fractions of the fitted stage. The crop is always
// stored in the original image orientation; rotation applies to its result.
export type CropView = {
  frame: NormalizedCrop
  origin: Point
  zoom: number
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(value, max))
}

export function fitView(frame: NormalizedCrop): CropView {
  return { frame, origin: { x: 0, y: 0 }, zoom: 1 }
}

export function sourceCrop({ frame, origin, zoom }: CropView): NormalizedCrop {
  return {
    x: (frame.x - origin.x) / zoom, y: (frame.y - origin.y) / zoom,
    width: frame.width / zoom, height: frame.height / zoom,
  }
}

export function squareFrame(frame: NormalizedCrop, image: Size): NormalizedCrop {
  const side = Math.min(frame.width * image.width, frame.height * image.height)
  const width = side / image.width
  const height = side / image.height
  return {
    x: frame.x + (frame.width - width) / 2,
    y: frame.y + (frame.height - height) / 2,
    width, height,
  }
}

export function nextClockwiseRotation(rotation: SpineImageRotation): SpineImageRotation {
  return ((rotation + 90) % 360) as SpineImageRotation
}

/**
 * Largest centered crop with the requested pixel aspect ratio in an image.
 * The aspect is width/height in the source's original orientation.
 */
export function centeredMaxCrop(aspect: number, image: Size): NormalizedCrop {
  const image_aspect = image.width / image.height
  if (!(aspect > 0) || !Number.isFinite(aspect) || !(image_aspect > 0) || !Number.isFinite(image_aspect)) {
    return { x: 0, y: 0, width: 1, height: 1 }
  }
  const width = image_aspect > aspect ? aspect / image_aspect : 1
  const height = image_aspect < aspect ? image_aspect / aspect : 1
  return {
    x: (1 - width) / 2,
    y: (1 - height) / 2,
    width,
    height,
  }
}

/** Bounds in original image coordinates after rotating the cropped result around its centre. */
export function rotatedCropBounds(crop: NormalizedCrop, rotation: SpineImageRotation): NormalizedCrop {
  if (rotation !== 90 && rotation !== 270) return crop
  const centerX = crop.x + crop.width / 2
  const centerY = crop.y + crop.height / 2
  return {
    x: centerX - crop.height / 2,
    y: centerY - crop.width / 2,
    width: crop.height,
    height: crop.width,
  }
}

/** Output aspect of the cropped pixels after applying the layer rotation. */
export function rotatedCropAspect(
  source: Pick<TextureSource, 'width' | 'height'>,
  crop: NormalizedCrop,
  rotation: SpineImageRotation,
): number {
  const aspect = (source.width * crop.width) / (source.height * crop.height)
  return rotation === 90 || rotation === 270 ? 1 / aspect : aspect
}

export function initialCrop(source: TextureSource, shape: SpineClipShape): NormalizedCrop {
  if (shape === 'rect') return { x: 0, y: 0, width: 1, height: 1 }
  return squareFrame({ x: 0.16, y: 0.16, width: 0.68, height: 0.68 }, source)
}

export function moveFrame(frame: NormalizedCrop, delta: Point): NormalizedCrop {
  return {
    ...frame,
    x: clamp(frame.x + delta.x, 0, 1 - frame.width),
    y: clamp(frame.y + delta.y, 0, 1 - frame.height),
  }
}

export function resizeFrame(
  frame: NormalizedCrop,
  handle: CropHandle,
  delta: Point,
  image: Size,
  lock: boolean,
): NormalizedCrop {
  if (!lock) {
    let { x, y, width, height } = frame
    if (handle.includes('w')) {
      const right = frame.x + frame.width
      x = clamp(frame.x + delta.x, 0, right - MIN_FRAME_SIZE)
      width = right - x
    } else if (handle.includes('e')) {
      width = clamp(frame.width + delta.x, MIN_FRAME_SIZE, 1 - frame.x)
    }
    if (handle.includes('n')) {
      const bottom = frame.y + frame.height
      y = clamp(frame.y + delta.y, 0, bottom - MIN_FRAME_SIZE)
      height = bottom - y
    } else if (handle.includes('s')) {
      height = clamp(frame.height + delta.y, MIN_FRAME_SIZE, 1 - frame.y)
    }
    return { x, y, width, height }
  }

  const minSide = Math.min(image.width, image.height) * MIN_LOCKED_SIDE_FRACTION
  if (handle === 'e' || handle === 'w') {
    const centerY = frame.y + frame.height / 2
    const anchorX = handle === 'w' ? frame.x + frame.width : frame.x
    const maxWidth = handle === 'w' ? anchorX : 1 - anchorX
    const maxHeight = 2 * Math.min(centerY, 1 - centerY)
    const side = Math.min(
      maxWidth * image.width,
      maxHeight * image.height,
      Math.max(minSide, frame.width * image.width + (handle === 'w' ? -delta.x : delta.x) * image.width),
    )
    const width = side / image.width
    const height = side / image.height
    return {
      x: clamp(handle === 'w' ? anchorX - width : anchorX, 0, 1 - width),
      y: clamp(centerY - height / 2, 0, 1 - height),
      width,
      height,
    }
  }
  if (handle === 'n' || handle === 's') {
    const centerX = frame.x + frame.width / 2
    const anchorY = handle === 'n' ? frame.y + frame.height : frame.y
    const maxHeight = handle === 'n' ? anchorY : 1 - anchorY
    const maxWidth = 2 * Math.min(centerX, 1 - centerX)
    const side = Math.min(
      maxHeight * image.height,
      maxWidth * image.width,
      Math.max(minSide, frame.height * image.height + (handle === 'n' ? -delta.y : delta.y) * image.height),
    )
    const width = side / image.width
    const height = side / image.height
    return {
      x: clamp(centerX - width / 2, 0, 1 - width),
      y: clamp(handle === 'n' ? anchorY - height : anchorY, 0, 1 - height),
      width,
      height,
    }
  }

  const left = handle.endsWith('w')
  const top = handle.startsWith('n')
  const anchorX = left ? frame.x + frame.width : frame.x
  const anchorY = top ? frame.y + frame.height : frame.y
  const maxWidth = left ? anchorX : 1 - anchorX
  const maxHeight = top ? anchorY : 1 - anchorY
  const dx = left ? -delta.x : delta.x
  const dy = top ? -delta.y : delta.y
  const change = (dx * image.width + dy * image.height) / 2
  const side = Math.min(
    maxWidth * image.width,
    maxHeight * image.height,
    Math.max(minSide, frame.width * image.width + change),
  )
  const width = side / image.width
  const height = side / image.height
  return {
    x: clamp(left ? anchorX - width : anchorX, 0, 1 - width),
    y: clamp(top ? anchorY - height : anchorY, 0, 1 - height),
    width,
    height,
  }
}

export function frameCenter(frame: NormalizedCrop): Point {
  return { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 }
}

// Keep the pixel under the pointer (or pinch midpoint) in place during zoom.
export function transformImage(view: CropView, requested: number, anchor: Point, destination = anchor): CropView {
  const zoom = clamp(requested, 1, 8)
  const factor = zoom / view.zoom
  const origin = {
    x: clamp(destination.x - (anchor.x - view.origin.x) * factor, 1 - zoom, 0),
    y: clamp(destination.y - (anchor.y - view.origin.y) * factor, 1 - zoom, 0),
  }
  return { frame: view.frame, origin, zoom }
}
