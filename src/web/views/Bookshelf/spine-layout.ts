import type { SpineDesign, SpineImageLayer, SpineLayer, TextureSource } from './book-texture'
import { BOOK_NO_SPINE_MIN_THICKNESS, BOOK_REFERENCE_HEIGHT } from './book-geometry'
import { orientedSize } from './spine-crop'

export const SPINE_HEADER = 44
export const SPINE_CONTENT_BOTTOM = BOOK_REFERENCE_HEIGHT - 36
export const DEFAULT_MARK_COLOR = '#306785'
export const SPINE_FONT = 'system-ui, sans-serif'
export const SPINE_MIN_FONT = 6
export const SPINE_MAX_FONT = 72

export function defaultSpine(title: string): SpineDesign {
  return {
    thickness: BOOK_NO_SPINE_MIN_THICKNESS,
    background: '#ffffff',
    layers: [{
      kind: 'text', text: title, size: 24, color: '#162d41', bold: true,
      vertical: true, x: 0.5, y: 0.45,
    }],
  }
}

export function imageLayer(source: TextureSource, index: number): SpineImageLayer {
  return { kind: 'image', source, width: 0.82, x: 0.5, y: 0.77 - (index % 4) * 0.14 }
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

let textContext: CanvasRenderingContext2D | null = null

function verticalTextHeight(text: string, size: number, bold: boolean) {
  // In mixed vertical text a Latin run advances by its shaped horizontal width.
  const runs = text.match(/[\x20-\x7e\p{Script=Latin}]+/gu) ?? []
  let height = Array.from(text).length * size * 1.06
  if (!runs.length) return height
  if (typeof document !== 'undefined') {
    textContext ??= document.createElement('canvas').getContext('2d')
    if (textContext) textContext.font = `${bold ? 700 : 400} ${size}px ${SPINE_FONT}`
  }
  for (const run of runs) {
    const count = Array.from(run).length
    const advance = textContext?.measureText(run).width ?? count * size * 0.62
    height += advance - count * size * 1.06
  }
  return height
}

function layerSize(layer: SpineLayer, thickness: number) {
  if (layer.kind === 'image') {
    const { crop } = layer.source
    const source = orientedSize(layer.source, layer.rotation ?? 0)
    const aspect = (source.width * crop.width) / (source.height * crop.height)
    return { width: thickness * layer.width, height: thickness * layer.width / aspect }
  }
  if (layer.vertical) {
    return { width: layer.size, height: verticalTextHeight(layer.text || ' ', layer.size, layer.bold) }
  }
  const characters = Array.from(layer.text || ' ')
  const units = characters.reduce((sum, char) => sum + (char.codePointAt(0)! < 128 ? 0.62 : 1), 0)
  return { width: layer.size * units, height: layer.size * 1.16 }
}

// The same fitted bounds drive SVG drawing, selection and drag limits.
export function layerBox(layer: SpineLayer, thickness: number) {
  const natural = layerSize(layer, thickness)
  const scale = Math.min(1, thickness / natural.width, (SPINE_CONTENT_BOTTOM - SPINE_HEADER) / natural.height)
  const width = natural.width * scale
  const height = natural.height * scale
  const cx = clamp(layer.x * thickness, width / 2, thickness - width / 2)
  const cy = clamp(layer.y * BOOK_REFERENCE_HEIGHT, SPINE_HEADER + height / 2, SPINE_CONTENT_BOTTOM - height / 2)
  return { x: cx - width / 2, y: cy - height / 2, cx, cy, width, height, scale }
}

export function moveLayer(layer: SpineLayer, thickness: number, dx: number, dy: number, snap = false): SpineLayer {
  const start = layerBox(layer, thickness)
  const x = snap && Math.abs(start.cx + dx - thickness / 2) <= 2 ? 0.5 : (start.cx + dx) / thickness
  const y = (start.cy + dy) / BOOK_REFERENCE_HEIGHT
  const { cx, cy } = layerBox({ ...layer, x, y }, thickness)
  return { ...layer, x: cx / thickness, y: cy / BOOK_REFERENCE_HEIGHT }
}

export function scaleLayer(layer: SpineLayer, thickness: number, dx: number, dy: number): SpineLayer {
  const { width, height, scale } = layerBox(layer, thickness)
  // Project the drag onto the diagonal, keeping the centre and aspect ratio fixed.
  const factor = scale * (1 + 2 * (width * dx + height * dy) / (width * width + height * height))
  return layer.kind === 'image'
    ? { ...layer, width: clamp(layer.width * factor, 0.08, 1) }
    : { ...layer, size: clamp(Math.round(layer.size * factor), SPINE_MIN_FONT, SPINE_MAX_FONT) }
}
