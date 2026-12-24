import type { NormalizedCrop, SpineClipShape, TextureSource } from './book-texture'

export type Point = { x: number; y: number }
export type CropCorner = 'nw' | 'ne' | 'sw' | 'se'
type Size = { width: number; height: number }

// Frame and image origin are fractions of the fitted stage. Only the resulting
// crop in original image coordinates goes into the saved texture.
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

export function resizeFrame(frame: NormalizedCrop, corner: CropCorner, delta: Point, image: Size, lock: boolean): NormalizedCrop {
  const left = corner.endsWith('w')
  const top = corner.startsWith('n')
  const anchorX = left ? frame.x + frame.width : frame.x
  const anchorY = top ? frame.y + frame.height : frame.y
  const maxWidth = left ? anchorX : 1 - anchorX
  const maxHeight = top ? anchorY : 1 - anchorY
  const dx = left ? -delta.x : delta.x
  const dy = top ? -delta.y : delta.y
  let width = Math.min(maxWidth, Math.max(0.03, frame.width + dx))
  let height = Math.min(maxHeight, Math.max(0.03, frame.height + dy))
  if (lock) {
    const change = (dx * image.width + dy * image.height) / 2
    const minSide = Math.min(image.width, image.height) * 0.05
    const side = Math.min(maxWidth * image.width, maxHeight * image.height,
      Math.max(minSide, frame.width * image.width + change))
    width = side / image.width
    height = side / image.height
  }
  return { x: left ? Math.max(0, anchorX - width) : anchorX, y: top ? Math.max(0, anchorY - height) : anchorY, width, height }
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
