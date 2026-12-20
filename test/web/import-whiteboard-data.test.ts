import {
  IMPORTED_IN_WHITEBOARD_TAG_NAME,
  IMPORT_WHITEBOARD_ATTRIBUTE,
  defaultImportWhiteboardPosition,
  parseImportWhiteboardPosition,
  withImportWhiteboardPosition,
  withoutImportWhiteboardPosition,
} from '../../src/web/views/Import/import-whiteboard-data'

test('reads valid whiteboard coordinates from attributes.import_whiteboard', () => {
  expect(parseImportWhiteboardPosition({
    [IMPORT_WHITEBOARD_ATTRIBUTE]: { x: 12, y: 34 },
    other: 'kept',
  })).toEqual({ x: 12, y: 34 })
})

test('rejects absent, malformed, and non-finite whiteboard coordinates', () => {
  expect(parseImportWhiteboardPosition({})).toBeNull()
  expect(parseImportWhiteboardPosition({ [IMPORT_WHITEBOARD_ATTRIBUTE]: null })).toBeNull()
  expect(parseImportWhiteboardPosition({
    [IMPORT_WHITEBOARD_ATTRIBUTE]: { x: '12', y: 34 },
  })).toBeNull()
  expect(parseImportWhiteboardPosition({
    [IMPORT_WHITEBOARD_ATTRIBUTE]: { x: Number.NaN, y: 34 },
  })).toBeNull()
})

test('setting and clearing coordinates preserves other attributes without mutation', () => {
  const original = { other: 'value', [IMPORT_WHITEBOARD_ATTRIBUTE]: { x: 1, y: 2 } }
  const moved = withImportWhiteboardPosition(original, { x: 5, y: 6 })
  expect(moved).toEqual({
    other: 'value',
    [IMPORT_WHITEBOARD_ATTRIBUTE]: { x: 5, y: 6 },
  })
  expect(original).toEqual({
    other: 'value',
    [IMPORT_WHITEBOARD_ATTRIBUTE]: { x: 1, y: 2 },
  })
  expect(withoutImportWhiteboardPosition(moved)).toEqual({ other: 'value' })
  expect(moved).toHaveProperty(IMPORT_WHITEBOARD_ATTRIBUTE)
})

test('uses the agreed special tag name and non-overlapping fallback slots', () => {
  expect(IMPORTED_IN_WHITEBOARD_TAG_NAME).toBe('sys/imported_in_whiteboard')
  expect(defaultImportWhiteboardPosition(0)).toEqual({ x: 24, y: 24 })
  expect(defaultImportWhiteboardPosition(1)).not.toEqual(defaultImportWhiteboardPosition(0))
})
