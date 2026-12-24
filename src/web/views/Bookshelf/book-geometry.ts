import type { BookTextureConfig } from './book-texture'

export const BOOK_REFERENCE_HEIGHT = 480
export const DEFAULT_BOOK_FACE_RATIO = 0.68
export const DEFAULT_BOOK_SPINE_RATIO = 0.07
export const BOOK_NO_SPINE_MIN_THICKNESS = 52
export const BOOK_SPINE_MIN_THICKNESS = 12
export const BOOK_MAX_THICKNESS = 80
export const BOOK_MIN_DEPTH = 80
export const BOOK_MAX_DEPTH = 500
export const BOOK_SPINE_FONT_SIZE_AT_REFERENCE = 12

export function getSpineDesign(config: BookTextureConfig | null) {
  return config?.version === 2 && config.mode === 'custom-spine' ? config.spine_design : undefined
}

export function bookThickness(config: BookTextureConfig | null, ratio: number) {
  const design = getSpineDesign(config)
  if (design) return design.thickness
  const min = config?.mode === 'no-spine' ? BOOK_NO_SPINE_MIN_THICKNESS : BOOK_SPINE_MIN_THICKNESS
  return Math.min(BOOK_MAX_THICKNESS, Math.max(min, Math.round(ratio * BOOK_REFERENCE_HEIGHT)))
}
