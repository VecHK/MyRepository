import {
  BOOK_TEXTURE_ATTRIBUTE,
  collectBookTextureFileIds,
  parseBookTexture,
} from '../../../shared/book-texture'
import { RepoArchiveError } from './errors'

const FILE_ID_KEY = /(?:^|_)file_id$/
const FILE_IDS_KEY = /(?:^|_)file_ids$/

function book_texture_error(item_key: string, message: string): RepoArchiveError {
  return new RepoArchiveError(
    'invalid_book_texture',
    `Item(${item_key}) 的 attributes.${BOOK_TEXTURE_ATTRIBUTE} 非法：${message}`,
  )
}

/**
 * The FileIDs referenced by a book_texture attribute. Throws when the
 * book_texture can no longer be parsed (the exporter's file collection also
 * relies on the same parser; an unparseable config cannot be rewritten
 * reliably).
 */
export function collect_book_texture_file_ids(value: unknown, item_key: string): string[] {
  const config = parseBookTexture(value)
  if (config === null) {
    throw book_texture_error(item_key, '无法解析该配置')
  }
  return collectBookTextureFileIds(config).map(file_id => String(file_id))
}

function rewrite_ref_value(
  item_key: string,
  key: string,
  value: unknown,
  resolve_blob_id: (file_id: string) => string | undefined,
): unknown {
  if (value === null) {
    return null
  }
  if (typeof value !== 'string') {
    throw book_texture_error(item_key, `${key} 的值必须是字符串或 null`)
  }
  const blob_id = resolve_blob_id(value)
  if (blob_id === undefined) {
    throw book_texture_error(item_key, `${key} 引用的文件不在归档 file_pool 中: ${JSON.stringify(value)}`)
  }
  return blob_id
}

function rewrite_book_texture_node(
  value: unknown,
  item_key: string,
  resolve_blob_id: (file_id: string) => string | undefined,
): unknown {
  if (Array.isArray(value)) {
    return value.map(child => rewrite_book_texture_node(child, item_key, resolve_blob_id))
  }
  if (value === null || typeof value !== 'object') {
    return value
  }

  const entries: Array<[string, unknown]> = []
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (FILE_IDS_KEY.test(key)) {
      if (!Array.isArray(child) || !child.every(entry => typeof entry === 'string')) {
        throw book_texture_error(item_key, `${key} 必须是字符串数组`)
      }
      entries.push([key, child.map(entry => rewrite_ref_value(
        item_key,
        key,
        entry,
        resolve_blob_id,
      ))])
    } else if (FILE_ID_KEY.test(key)) {
      entries.push([key, rewrite_ref_value(item_key, key, child, resolve_blob_id)])
    } else {
      entries.push([key, rewrite_book_texture_node(child, item_key, resolve_blob_id)])
    }
  }
  return Object.fromEntries(entries)
}

/**
 * Copy `value` and replace every legacy FileID inside book_texture with the
 * blob id at the same field (v3 keeps the `file_id` / `*_file_id` field names;
 * only the values change). Handles both the legacy v1 shapes and the current
 * v2 book_texture shapes, and preserves whether the attribute was stored as a
 * JSON string or as an object.
 */
export function rewrite_book_texture_value(
  value: unknown,
  item_key: string,
  resolve_blob_id: (file_id: string) => string | undefined,
): unknown {
  const config = parseBookTexture(value)
  if (config === null) {
    throw book_texture_error(item_key, '无法解析该配置')
  }
  // Validate every reference the parser knows about up front so the error is
  // deterministic even if a shape has a duplicate or unusual field.
  for (const file_id of collectBookTextureFileIds(config)) {
    if (resolve_blob_id(String(file_id)) === undefined) {
      throw book_texture_error(
        item_key,
        `引用的文件不在归档 file_pool 中: ${JSON.stringify(String(file_id))}`,
      )
    }
  }

  if (typeof value === 'string') {
    let parsed: unknown
    try {
      parsed = JSON.parse(value)
    } catch {
      throw book_texture_error(item_key, '无法解析 JSON 字符串')
    }
    const rewritten = rewrite_book_texture_node(parsed, item_key, resolve_blob_id)
    return JSON.stringify(rewritten)
  }
  return rewrite_book_texture_node(value, item_key, resolve_blob_id)
}

/**
 * Rewrite `attributes.book_texture` if present, returning new attributes.
 * Other attributes are copied by reference (they are native JSON objects
 * produced by the Zod parse).
 */
export function rewrite_book_texture_attributes(
  attributes: Record<string, unknown>,
  item_key: string,
  resolve_blob_id: (file_id: string) => string | undefined,
): { attributes: Record<string, unknown>; rewritten: boolean } {
  const raw = attributes[BOOK_TEXTURE_ATTRIBUTE]
  if (raw === undefined) {
    return { attributes, rewritten: false }
  }
  const next = rewrite_book_texture_value(raw, item_key, resolve_blob_id)
  return {
    attributes: { ...attributes, [BOOK_TEXTURE_ATTRIBUTE]: next },
    rewritten: true,
  }
}
