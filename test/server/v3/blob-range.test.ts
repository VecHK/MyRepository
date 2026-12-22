import { describe, expect, test } from 'vitest'

import { blob_etag, resolve_byte_range } from '../../../src/server/blob-range'

describe('resolve_byte_range', () => {
  test('no Range / invalid unit / multi-range fall back to a full response', () => {
    expect(resolve_byte_range(undefined, 10)).toEqual({ kind: 'full' })
    expect(resolve_byte_range('items=0-1', 10)).toEqual({ kind: 'full' })
    expect(resolve_byte_range('bytes=0-1, 4-5', 10)).toEqual({ kind: 'full' })
    expect(resolve_byte_range('bytes=abc-def', 10)).toEqual({ kind: 'full' })
    expect(resolve_byte_range('bytes=-', 10)).toEqual({ kind: 'full' })
  })

  test('resolves start/end, open-ended and suffix ranges', () => {
    expect(resolve_byte_range('bytes=0-3', 10)).toEqual({ kind: 'partial', start: 0, end: 3 })
    expect(resolve_byte_range('bytes=5-', 10)).toEqual({ kind: 'partial', start: 5, end: 9 })
    expect(resolve_byte_range('bytes=-3', 10)).toEqual({ kind: 'partial', start: 7, end: 9 })
    expect(resolve_byte_range('bytes=-100', 10)).toEqual({ kind: 'partial', start: 0, end: 9 })
    expect(resolve_byte_range('bytes=2-100', 10)).toEqual({ kind: 'partial', start: 2, end: 9 })
  })

  test('valid syntax outside the file is unsatisfiable', () => {
    expect(resolve_byte_range('bytes=10-', 10)).toEqual({ kind: 'unsatisfiable' })
    expect(resolve_byte_range('bytes=20-30', 10)).toEqual({ kind: 'unsatisfiable' })
    expect(resolve_byte_range('bytes=5-2', 10)).toEqual({ kind: 'unsatisfiable' })
    expect(resolve_byte_range('bytes=-0', 10)).toEqual({ kind: 'unsatisfiable' })
    expect(resolve_byte_range('bytes=0-', 0)).toEqual({ kind: 'unsatisfiable' })
  })

  test('strong ETag is the quoted content id', () => {
    expect(blob_etag('a'.repeat(64))).toBe(`"${'a'.repeat(64)}"`)
  })
})
