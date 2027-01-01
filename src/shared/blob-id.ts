import { collectBookTextureFileIds, parseBookTexture } from './book-texture'

const PREFIX = '$blob_'
const HASH = /^[0-9a-f]{64}$/

/** Both public and historical IDs resolve to one content hash. */
export function parseBlobId(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const hash = value.startsWith(PREFIX) ? value.slice(PREFIX.length) : value
  return HASH.test(hash) ? hash : null
}

export function isBlobId(value: unknown): value is string {
  return parseBlobId(value) !== null
}

export function formatBlobId(value: string): string {
  const hash = parseBlobId(value)
  if (!hash) throw new Error('无效的 Blob ID')
  return PREFIX + hash
}

// GC also protects legacy bare hashes. Archives only require explicit links in
// unstructured text: an arbitrary checksum need not name a file in this repo.
type ReferenceMode = 'conservative' | 'explicit'

export function extractBlobReferences(text: string, mode: ReferenceMode = 'conservative'): Set<string> {
  const ids = new Set<string>()
  for (const match of text.matchAll(/(?:(\$blob_)|(?<![a-f0-9]))([a-f0-9]{64})(?![a-f0-9])/gi)) {
    if (match[1] || mode === 'conservative') ids.add(match[2].toLowerCase())
  }
  return ids
}

/** Keep legacy (non-hash) texture FileIDs and their multiplicity for archives. */
export function textureFileIds(value: unknown): string[] | null {
  const config = parseBookTexture(value)
  return config && collectBookTextureFileIds(config)
}

export function attributeBlobReferences(attributes: Record<string, unknown>, mode: ReferenceMode) {
  const hashes = extractBlobReferences(JSON.stringify(attributes), mode)
  const texture = textureFileIds(attributes.book_texture)
  // A texture can itself be JSON encoded, with escaped FileIDs.
  for (const file of texture ?? []) {
    const hash = parseBlobId(file)
    if (hash) hashes.add(hash)
    else if (mode === 'conservative') {
      for (const hash of extractBlobReferences(file)) hashes.add(hash)
    }
  }
  return { hashes, texture }
}

// Only the reserved book_texture payload has typed FileID fields. Other
// attributes (including hashes that are just text) must round-trip verbatim.
export function publicTextureIds(value: unknown): unknown {
  if (typeof value === 'string') {
    try {
      const decoded = JSON.parse(value)
      if (decoded && typeof decoded === 'object') return JSON.stringify(publicTextureIds(decoded))
    } catch { /* Unrecognized legacy texture. */ }
    return value
  }
  function map(node: unknown, key: string): unknown {
    if (Array.isArray(node)) return node.map(child => map(child, key))
    if (node && typeof node === 'object') {
      return Object.fromEntries(Object.entries(node).map(([name, child]) => [name, map(child, name)]))
    }
    return /(?:^|_)file_ids?$/.test(key) && isBlobId(node) ? formatBlobId(node) : node
  }
  return map(value, '')
}
