export type ByteRangeResolution =
  | { kind: 'full' }
  | { kind: 'partial'; start: number; end: number }
  | { kind: 'unsatisfiable' }

const FULL: ByteRangeResolution = { kind: 'full' }
const UNSATISFIABLE: ByteRangeResolution = { kind: 'unsatisfiable' }

/**
 * Resolve a single-range `Range` header against a known file size.
 *
 * - Malformed headers, non-byte units and multi-range requests are ignored
 *   (return full 200), which is allowed by RFC 9110 and avoids claiming
 *   multipart/byteranges support.
 * - Syntactically valid but out-of-bounds ranges are 416.
 */
export function resolve_byte_range(
  header: string | undefined | null,
  size: number,
): ByteRangeResolution {
  if (typeof header !== 'string') return FULL
  const value = header.trim()
  if (!value.toLowerCase().startsWith('bytes=')) return FULL
  const spec = value.slice('bytes='.length).trim()
  if (spec.includes(',')) return FULL
  const match = /^(\d*)-(\d*)$/.exec(spec)
  if (match === null) return FULL
  const raw_start = match[1] ?? ''
  const raw_end = match[2] ?? ''
  if (raw_start === '' && raw_end === '') return FULL
  if (size < 0 || !Number.isFinite(size)) return FULL
  const total = BigInt(Math.trunc(size))
  if (total === 0n) return UNSATISFIABLE

  let start: bigint
  let end: bigint
  if (raw_start === '') {
    const suffix = BigInt(raw_end)
    if (suffix === 0n) return UNSATISFIABLE
    start = total > suffix ? total - suffix : 0n
    end = total - 1n
  } else {
    start = BigInt(raw_start)
    end = raw_end === '' ? total - 1n : BigInt(raw_end)
    if (start >= total) return UNSATISFIABLE
    if (end < start) return UNSATISFIABLE
    if (end >= total) end = total - 1n
  }

  return { kind: 'partial', start: Number(start), end: Number(end) }
}

/** Strong ETag for an immutable content-addressed blob. */
export function blob_etag(blob_id: string): string {
  return `"${blob_id}"`
}
