import type { Attributes } from '../../../shared/attributes'
import type { Item } from '../../../shared/item'

export const IMPORTED_IN_WHITEBOARD_TAG_NAME = 'sys/imported_in_whiteboard'
export const IMPORT_WHITEBOARD_ATTRIBUTE = 'import_whiteboard'

export type ImportWhiteboardPosition = {
  x: number
  y: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseImportWhiteboardPosition(
  attributes: Item['attributes'],
): ImportWhiteboardPosition | null {
  const raw = attributes[IMPORT_WHITEBOARD_ATTRIBUTE]
  if (!isRecord(raw)) {
    return null
  }
  const { x, y } = raw
  if (
    typeof x !== 'number'
    || !Number.isFinite(x)
    || typeof y !== 'number'
    || !Number.isFinite(y)
  ) {
    return null
  }
  return { x, y }
}

export function withImportWhiteboardPosition<T extends Attributes>(
  attributes: T,
  position: ImportWhiteboardPosition,
): T {
  return {
    ...attributes,
    [IMPORT_WHITEBOARD_ATTRIBUTE]: {
      x: position.x,
      y: position.y,
    },
  }
}

export function withoutImportWhiteboardPosition<T extends Attributes>(
  attributes: T,
): T {
  const next = { ...attributes }
  delete next[IMPORT_WHITEBOARD_ATTRIBUTE]
  return next
}

export function sameImportWhiteboardPosition(
  a: ImportWhiteboardPosition | null,
  b: ImportWhiteboardPosition | null,
): boolean {
  return a !== null && b !== null && a.x === b.x && a.y === b.y
}

export function defaultImportWhiteboardPosition(index: number): ImportWhiteboardPosition {
  const columns = 4
  return {
    x: 24 + (index % columns) * 232,
    y: 24 + Math.floor(index / columns) * 144,
  }
}
