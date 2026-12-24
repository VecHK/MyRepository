import fs from 'node:fs/promises'
import type { Dirent } from 'node:fs'
import path from 'node:path'
import type { FileID } from '../legacy/core/File'
import { parseFileID } from '../legacy/core/File'
import type { Item_raw } from '../legacy/core/Item'
import type { Tag } from '../legacy/core/Tag'
import {
  collectBookTextureFileIds,
  parseBookTexture,
} from '../../shared/book-texture'
import {
  REPO_EXPORT_FILE_POOL_DIR,
  REPO_EXPORT_FORMAT,
  REPO_EXPORT_STRUCTURE_PATH,
  REPO_EXPORT_VERSION,
} from '../../shared/repo-export'
import { create_tar, type TarEntry } from '../../web/views/Library/shared/tar'
import {
  archive_file_pool_path,
  is_safe_archive_file_id,
} from './path-safety'
import {
  parse_repo_archive_structure,
  type RepoArchiveItemV2,
  type RepoArchiveStructureV2,
  type RepoArchiveTagV2,
} from './schema'
import { validate_repo_archive_structure } from './validate'

export type LegacyV2Item = Item_raw
export type LegacyV2Tag = Tag

export type LegacyV2Storage = {
  items: LegacyV2Item[]
  tags: LegacyV2Tag[]
}

/** Legacy `original` / `cover` FileIDs are named `<number>[.<format>]`. */
export const LEGACY_FILE_POOL_SPLIT_INTERVAL = 2000

/**
 * The legacy v2 `original` field is a file id for file leaves. There is no
 * MIME metadata in the old storage, so the extension is the only explicit
 * signal available for "image vs arbitrary file" classification.
 */
export const LEGACY_IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([
  'jpg', 'jpeg', 'jfif', 'png', 'apng', 'webp', 'gif', 'avif', 'bmp',
  'tif', 'tiff', 'svg', 'ico', 'heic', 'heif',
])

export type LegacyV2Classification = {
  role: RepoArchiveItemV2['role']
  kind: string | null
}

function legacy_extension(file_id: string): string {
  return path.extname(file_id).slice(1).toLowerCase()
}

function legacy_classification_error(item: LegacyV2Item): Error {
  const original_kind = item.original === null
    ? 'null'
    : Array.isArray(item.original)
      ? `ItemID[](${item.original.length})`
      : `FileID(${JSON.stringify(item.original)})`
  const attribute_keys = item.attributes === null || typeof item.attributes !== 'object'
    ? '(非对象)'
    : Object.keys(item.attributes).join(', ')
  return new Error(
    `无法归类 legacy Item(id=${item.id}, title=${JSON.stringify(item.title)}): ` +
      `original=${original_kind}, attributes=[${attribute_keys}]。` +
      '请先显式确定其 role/kind 后再导出',
  )
}

/**
 * Explicit legacy classification (approved mapping):
 *  - file leaf (original is a string): image when the extension is an image
 *    extension, otherwise file;
 *  - child container (original is an array): entity, kind 'manga';
 *  - attributes.listing: entity, kind 'saved-query';
 *  - attributes.steps / attributes.import_whiteboard: entity, kind 'import-option';
 *  - anything else: throw rather than guessing.
 */
export function classify_legacy_v2_item(item: LegacyV2Item): LegacyV2Classification {
  if (typeof item.original === 'string') {
    return LEGACY_IMAGE_EXTENSIONS.has(legacy_extension(item.original))
      ? { role: 'image', kind: null }
      : { role: 'file', kind: null }
  }
  if (Array.isArray(item.original)) {
    return { role: 'entity', kind: 'manga' }
  }

  const attributes = (item.attributes ?? {}) as Record<string, unknown>
  if (Array.isArray(attributes.queries)) {
    return { role: 'entity', kind: 'repository-options' }
  }
  if (attributes.listing !== undefined) {
    return { role: 'entity', kind: 'saved-query' }
  }
  if (attributes.steps !== undefined || attributes.import_whiteboard !== undefined) {
    return { role: 'entity', kind: 'import-option' }
  }
  throw legacy_classification_error(item)
}

/**
 * Legacy v2 file pool path: `<filepool>/<floor(number / 2000) * 2000>/<FileID>`.
 * Mirrors `getFileBasePath` in src/server/legacy/repo/file-pool.ts.
 */
export function legacy_file_pool_file_path(filepool_path: string, file_id: string): string {
  if (!is_safe_archive_file_id(file_id)) {
    throw new Error(`非法 legacy FileID: ${JSON.stringify(file_id)}`)
  }
  let file_number: number
  try {
    const parsed = parseFileID(file_id as FileID)
    file_number = parsed[0]
  } catch (error) {
    throw new Error(
      `非法 legacy FileID（无法解析数字前缀）: ${JSON.stringify(file_id)}：` +
        `${error instanceof Error ? error.message : String(error)}`,
    )
  }
  const split = Math.floor(file_number / LEGACY_FILE_POOL_SPLIT_INTERVAL) * LEGACY_FILE_POOL_SPLIT_INTERVAL
  return path.join(filepool_path, String(split), file_id)
}

// Mirrors the frontend filename sanitizer so legacy exports use the same
// `<根 Item 标题>.repo.tar` naming convention.
const INVALID_FILENAME_CHARS = /[<>:"/\\|?*\u0000-\u001F]/g
const TRAILING_DOTS_AND_SPACES = /[. ]+$/g
const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i

export function sanitize_legacy_archive_filename_part(title: string): string {
  const name = title
    .replace(INVALID_FILENAME_CHARS, '')
    .trim()
    .replace(TRAILING_DOTS_AND_SPACES, '')
  if (
    name === ''
    || name === '.'
    || name === '..'
    || WINDOWS_RESERVED_NAME.test(name)
  ) {
    return ''
  }
  return name
}

export function make_legacy_archive_filename(title: string): string {
  const base_name = sanitize_legacy_archive_filename_part(title) || 'untitled'
  return `${base_name}.repo.tar`
}

export function make_unique_legacy_archive_filename(
  title: string,
  used_names: Set<string>,
): string {
  const base_name = sanitize_legacy_archive_filename_part(title) || 'untitled'
  let index = 0
  while (true) {
    const suffix = index === 0 ? '' : `(${index})`
    const candidate = `${base_name}${suffix}.repo.tar`
    const key = candidate.toLowerCase()
    if (!used_names.has(key)) {
      used_names.add(key)
      return candidate
    }
    index += 1
  }
}

function is_record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function is_legacy_id(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function shape_error(file_path: string, message: string): Error {
  return new Error(`legacy 数据格式非法（${file_path}）：${message}`)
}

function parse_legacy_item(raw: unknown, file_path: string): LegacyV2Item {
  if (!is_record(raw)) {
    throw shape_error(file_path, 'Item 必须是 JSON 对象')
  }
  if (!is_legacy_id(raw.id)) {
    throw shape_error(file_path, 'Item.id 必须是正整数')
  }
  if (typeof raw.title !== 'string') {
    throw shape_error(file_path, 'Item.title 必须是字符串')
  }
  if (!is_record(raw.attributes)) {
    throw shape_error(file_path, 'Item.attributes 必须是 JSON 对象')
  }
  if (!Array.isArray(raw.tags) || !raw.tags.every(is_legacy_id)) {
    throw shape_error(file_path, 'Item.tags 必须是正整数数组')
  }
  if (!(raw.parent === null || is_legacy_id(raw.parent))) {
    throw shape_error(file_path, 'Item.parent 必须是 null 或正整数')
  }
  if (
    !(
      raw.original === null
      || typeof raw.original === 'string'
      || (Array.isArray(raw.original) && raw.original.every(is_legacy_id))
    )
  ) {
    throw shape_error(file_path, 'Item.original 必须是 null、FileID 字符串或 ItemID 数组')
  }
  if (!(raw.cover === null || typeof raw.cover === 'string')) {
    throw shape_error(file_path, 'Item.cover 必须是 null 或 FileID 字符串')
  }
  if (!(raw.release_date === null || raw.release_date === undefined || typeof raw.release_date === 'string')) {
    throw shape_error(file_path, 'Item.release_date 必须是 null 或日期字符串')
  }
  if (typeof raw.create_date !== 'string' || typeof raw.update_date !== 'string') {
    throw shape_error(file_path, 'Item.create_date / update_date 必须是日期字符串')
  }
  for (const key of ['cover_width', 'cover_height'] as const) {
    if (raw[key] !== undefined) {
      if (typeof raw[key] !== 'number' || !Number.isFinite(raw[key]) || raw[key] < 0) {
        throw shape_error(file_path, `Item.${key} 必须是非负数`)
      }
    }
  }

  // The legacy v2 loader normalizes titles to NFC when reading item-pool files.
  return {
    ...raw,
    title: raw.title.normalize('NFC'),
    release_date: raw.release_date ?? null,
    cover_width: raw.cover_width ?? 0,
    cover_height: raw.cover_height ?? 0,
  } as unknown as LegacyV2Item
}

function parse_legacy_tag(raw: unknown, file_path: string): LegacyV2Tag {
  if (!is_record(raw)) {
    throw shape_error(file_path, 'Tag 必须是 JSON 对象')
  }
  if (!is_legacy_id(raw.id)) {
    throw shape_error(file_path, 'Tag.id 必须是正整数')
  }
  if (typeof raw.name !== 'string' || raw.name.length === 0) {
    throw shape_error(file_path, 'Tag.name 必须是非空字符串')
  }
  if (!is_record(raw.attributes)) {
    throw shape_error(file_path, 'Tag.attributes 必须是 JSON 对象')
  }
  return raw as unknown as LegacyV2Tag
}

async function list_json_files(directory: string): Promise<string[]> {
  let entries: Dirent[]
  try {
    entries = await fs.readdir(directory, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(`找不到 legacy v2 数据目录: ${directory}`)
    }
    throw error
  }
  const files: string[] = []
  for (const entry of entries) {
    const entry_path = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      files.push(...await list_json_files(entry_path))
    } else if (entry.isFile() && entry.name.endsWith('.json')) {
      files.push(entry_path)
    }
  }
  return files.sort()
}

async function read_pool_json_files(
  pool_directory: string,
): Promise<Array<{ file_path: string; raw: unknown }>> {
  const files = await list_json_files(pool_directory)
  const result: Array<{ file_path: string; raw: unknown }> = []
  for (const file_path of files) {
    let text: string
    try {
      text = await fs.readFile(file_path, 'utf8')
    } catch (error) {
      throw new Error(
        `读取 legacy 池文件失败（${file_path}）：${error instanceof Error ? error.message : String(error)}`,
      )
    }
    try {
      result.push({ file_path, raw: JSON.parse(text) as unknown })
    } catch (error) {
      throw new Error(
        `解析 legacy 池 JSON 失败（${file_path}）：${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }
  return result
}

/**
 * Read and validate the old v2 storage: `item-pool/**\/*.json` and
 * `tag-pool/**\/*.json` under `storage_path`. The split directory layout is
 * discovered by walking the pool directories, not assumed from ids.
 */
export async function load_legacy_v2_storage(storage_path: string): Promise<LegacyV2Storage> {
  const item_entries = await read_pool_json_files(path.join(storage_path, 'item-pool'))
  const tag_entries = await read_pool_json_files(path.join(storage_path, 'tag-pool'))

  const items_by_id = new Map<number, LegacyV2Item>()
  for (const entry of item_entries) {
    const item = parse_legacy_item(entry.raw, entry.file_path)
    if (items_by_id.has(item.id)) {
      throw shape_error(entry.file_path, `Item.id 重复: ${item.id}`)
    }
    items_by_id.set(item.id, item)
  }

  const tags_by_id = new Map<number, LegacyV2Tag>()
  const tag_names = new Map<string, LegacyV2Tag>()
  for (const entry of tag_entries) {
    const tag = parse_legacy_tag(entry.raw, entry.file_path)
    if (tags_by_id.has(tag.id)) {
      throw shape_error(entry.file_path, `Tag.id 重复: ${tag.id}`)
    }
    tags_by_id.set(tag.id, tag)
    const name_key = tag.name.toLowerCase()
    if (tag_names.has(name_key)) {
      throw shape_error(
        entry.file_path,
        `Tag 名称大小写不敏感重复: ${JSON.stringify(tag_names.get(name_key)!.name)} 与 ${JSON.stringify(tag.name)}`,
      )
    }
    tag_names.set(name_key, tag)
  }

  const items = [...items_by_id.values()].sort((left, right) => left.id - right.id)
  const tags = [...tags_by_id.values()].sort((left, right) => left.id - right.id)

  for (const item of items) {
    if (item.parent !== null && !items_by_id.has(item.parent)) {
      throw new Error(
        `legacy Item(id=${item.id}) 的 parent 指向不存在的 Item(id=${item.parent})`,
      )
    }
    if (Array.isArray(item.original)) {
      for (const child_id of item.original) {
        if (child_id === item.id) {
          throw new Error(`legacy Item(id=${item.id}) 的 original 包含自身（环）`)
        }
        if (!items_by_id.has(child_id)) {
          throw new Error(
            `legacy Item(id=${item.id}) 的 original 引用了不存在的 Item(id=${child_id})`,
          )
        }
      }
    }
    for (const tag_id of item.tags) {
      if (!tags_by_id.has(tag_id)) {
        throw new Error(
          `legacy Item(id=${item.id}) 的 tags 引用了不存在的 Tag(id=${tag_id})`,
        )
      }
    }
  }

  return { items, tags }
}

/**
 * Climb the legacy `parent` chain to the top-level root (parent === null).
 * Throws on missing parents and parent-chain cycles.
 */
export function resolve_legacy_v2_root(
  item_id: number,
  items_by_id: ReadonlyMap<number, LegacyV2Item>,
): LegacyV2Item {
  const visited = new Set<number>()
  let current = items_by_id.get(item_id)
  if (current === undefined) {
    throw new Error(`找不到 legacy Item(id=${item_id})`)
  }
  while (true) {
    if (visited.has(current.id)) {
      throw new Error(`legacy Item 的 parent 链存在循环（Item id=${current.id}）`)
    }
    visited.add(current.id)
    if (current.parent === null) {
      return current
    }
    const parent = items_by_id.get(current.parent)
    if (parent === undefined) {
      throw new Error(
        `legacy Item(id=${current.id}) 的 parent 指向不存在的 Item(id=${current.parent})`,
      )
    }
    current = parent
  }
}

/**
 * Collect the single-parent tree rooted at `root_id` in DFS pre-order (the
 * same order the frontend exporter uses). `claimed` is shared across roots in
 * an all-roots export so a shared child or an item in two trees is rejected.
 */
export function collect_legacy_v2_tree(
  root_id: number,
  items_by_id: ReadonlyMap<number, LegacyV2Item>,
  claimed: Map<number, number> = new Map(),
): LegacyV2Item[] {
  const ordered: LegacyV2Item[] = []
  const visiting = new Set<number>()
  const done = new Set<number>()

  function visit(item_id: number, parent_id: number | null): void {
    const item = items_by_id.get(item_id)
    if (item === undefined) {
      throw new Error(`找不到 legacy Item(id=${item_id})`)
    }
    if (visiting.has(item_id)) {
      throw new Error(`legacy Item 树存在环（涉及 Item id=${item_id}）`)
    }
    if (done.has(item_id)) {
      throw new Error(`不支持共享子项或重复 children：Item(id=${item_id}) 被多次引用`)
    }
    const owner = claimed.get(item_id)
    if (owner !== undefined) {
      throw new Error(
        `不支持共享子项：Item(id=${item_id}) 同时属于 root Item(id=${owner}) 与 root Item(id=${root_id})`,
      )
    }
    if (parent_id === null) {
      if (item.parent !== null) {
        throw new Error(
          `Item(id=${item_id}) 不是顶层 root（parent=${item.parent}），无法作为单棵树导出`,
        )
      }
    } else if (item.parent !== parent_id) {
      throw new Error(
        `Item(id=${item_id}) 的 parent(${item.parent}) 与 children 引用（父 Item id=${parent_id}）不一致`,
      )
    }

    visiting.add(item_id)
    ordered.push(item)
    if (Array.isArray(item.original)) {
      for (const child_id of item.original) {
        visit(child_id, item_id)
      }
    }
    visiting.delete(item_id)
    done.add(item_id)
    claimed.set(item_id, root_id)
  }

  visit(root_id, null)
  return ordered
}

export type LegacyV2Tree = {
  root: LegacyV2Item
  items: LegacyV2Item[]
}

/**
 * Plan the trees to export:
 *  - with `selected_item_id`: resolve it to its top-level ancestor (like the
 *    old UI export) and return only that tree;
 *  - otherwise: one tree per parent===null root, in ascending id order, and
 *    require every item to be reachable from a root.
 */
export function plan_legacy_v2_export_trees(
  items: readonly LegacyV2Item[],
  selected_item_id?: number,
): LegacyV2Tree[] {
  const items_by_id = new Map<number, LegacyV2Item>(
    items.map(item => [item.id as number, item]),
  )
  if (selected_item_id !== undefined) {
    const selected = items_by_id.get(selected_item_id)
    if (selected === undefined) {
      throw new Error(`找不到 legacy Item(id=${selected_item_id})`)
    }
    const root = resolve_legacy_v2_root(selected_item_id, items_by_id)
    const claimed = new Map<number, number>()
    const ordered = collect_legacy_v2_tree(root.id, items_by_id, claimed)
    if (!ordered.some(item => item.id === selected_item_id)) {
      throw new Error(
        `Item(id=${selected_item_id}) 的 parent 链 root Item(id=${root.id}) 与其 children 树不一致`,
      )
    }
    return [{ root, items: ordered }]
  }

  if (items.length === 0) {
    return []
  }
  const roots = items
    .filter(item => item.parent === null)
    .sort((left, right) => left.id - right.id)
  if (roots.length === 0) {
    throw new Error('item-pool 中没有 parent=null 的顶层 Root（parent 链可能成环）')
  }

  const claimed = new Map<number, number>()
  const trees: LegacyV2Tree[] = []
  for (const root of roots) {
    const ordered = collect_legacy_v2_tree(root.id, items_by_id, claimed)
    trees.push({ root, items: ordered })
  }

  const unreachable = items.filter(item => !claimed.has(item.id))
  if (unreachable.length > 0) {
    throw new Error(
      `有 ${unreachable.length} 个 Item 无法从任何顶层 Root 到达：` +
        unreachable.slice(0, 10).map(item => `Item(id=${item.id})`).join(', ') +
        (unreachable.length > 10 ? ' …' : ''),
    )
  }
  return trees
}

export type BuildLegacyV2ArchiveInput = {
  root: LegacyV2Item
  /** DFS pre-order tree items, starting with `root`. */
  items: readonly LegacyV2Item[]
  /** All legacy tags (every tag is written to every archive). */
  tags: readonly LegacyV2Tag[]
  exported_at: string
}

export type BuiltLegacyV2Archive = {
  structure: RepoArchiveStructureV2
  /** Sorted legacy FileIDs referenced by this tree. */
  file_ids: string[]
}

function normalize_cover_dimension(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
}

/**
 * Build and validate the archive-v2 document for one legacy tree. The
 * returned `file_ids` are the sorted legacy FileIDs to place in file_pool/
 * (old FileID names; the importer hashes their contents into blob ids).
 */
export function build_legacy_v2_archive_structure(
  input: BuildLegacyV2ArchiveInput,
): BuiltLegacyV2Archive {
  const { root, items, tags, exported_at } = input

  const key_by_item_id = new Map<number, string>()
  items.forEach((item, index) => {
    key_by_item_id.set(item.id, `item-${index + 1}`)
  })
  const root_key = key_by_item_id.get(root.id)
  if (root_key === undefined) {
    throw new Error(`导出树缺少根 Item(id=${root.id})`)
  }

  const archive_tags: RepoArchiveTagV2[] = [...tags]
    .sort((left, right) => left.id - right.id)
    .map(tag => ({
      source_id: tag.id,
      name: tag.name,
      attributes: tag.attributes as unknown as RepoArchiveTagV2['attributes'],
    }))
  const tag_name_by_id = new Map(tags.map(tag => [tag.id, tag.name]))

  const file_ids = new Set<string>()
  function add_file_id(file_id: string, item: LegacyV2Item, field: string): void {
    if (!is_safe_archive_file_id(file_id)) {
      throw new Error(
        `Item(id=${item.id}) 的 ${field} FileID 非法: ${JSON.stringify(file_id)}`,
      )
    }
    file_ids.add(file_id)
  }

  const archive_items: RepoArchiveItemV2[] = items.map(item => {
    const classification = classify_legacy_v2_item(item)

    let file: string | null = null
    let children: string[] = []
    if (typeof item.original === 'string') {
      add_file_id(item.original, item, 'original')
      file = archive_file_pool_path(item.original)
    } else if (Array.isArray(item.original)) {
      children = item.original.map(child_id => {
        const child_key = key_by_item_id.get(child_id)
        if (child_key === undefined) {
          throw new Error(
            `Item(id=${item.id}) 的 children 引用了不在导出树中的 Item(id=${child_id})`,
          )
        }
        return child_key
      })
    }

    let cover: string | null = null
    if (item.cover !== null) {
      add_file_id(item.cover, item, 'cover')
      cover = archive_file_pool_path(item.cover)
    }

    const raw_book_texture = (item.attributes as Record<string, unknown>).book_texture
    if (raw_book_texture !== undefined) {
      const config = parseBookTexture(raw_book_texture)
      if (config === null) {
        throw new Error(
          `Item(id=${item.id}) 的 attributes.book_texture 无法解析，无法收集其文件引用`,
        )
      }
      for (const file_id of collectBookTextureFileIds(config)) {
        add_file_id(String(file_id), item, 'attributes.book_texture')
      }
    }

    const archive_tag_names: string[] = []
    for (const tag_id of item.tags) {
      const tag_name = tag_name_by_id.get(tag_id)
      if (tag_name === undefined) {
        throw new Error(`Item(id=${item.id}) 引用了不存在的 Tag(id=${tag_id})`)
      }
      archive_tag_names.push(tag_name)
    }

    const key = key_by_item_id.get(item.id)
    if (key === undefined) {
      throw new Error(`导出树缺少 Item(id=${item.id}) 的归档 key`)
    }

    return {
      key,
      source_id: item.id,
      role: classification.role,
      kind: classification.kind,
      title: item.title,
      attributes: item.attributes as unknown as RepoArchiveItemV2['attributes'],
      tags: archive_tag_names,
      children,
      file,
      cover,
      cover_width: normalize_cover_dimension(item.cover_width),
      cover_height: normalize_cover_dimension(item.cover_height),
      release_date: item.release_date ?? null,
      create_date: item.create_date,
      update_date: item.update_date,
    }
  })

  const structure_without_check: RepoArchiveStructureV2 = {
    format: REPO_EXPORT_FORMAT,
    version: REPO_EXPORT_VERSION,
    exported_at,
    root: root_key,
    items: archive_items,
    tags: archive_tags,
  }

  // Self-check: the generated document must satisfy the same strict schema
  // and graph rules the v3 importer applies.
  const parsed = parse_repo_archive_structure(structure_without_check)
  const sorted_file_ids = [...file_ids].sort()
  validate_repo_archive_structure(parsed, {
    archive_file_paths: new Set(sorted_file_ids.map(file_id => archive_file_pool_path(file_id))),
  })

  return { structure: parsed, file_ids: sorted_file_ids }
}

export type LegacyV2ExportedArchive = {
  root_id: number
  root_key: string
  root_title: string
  root_role: RepoArchiveItemV2['role']
  root_kind: string | null
  archive_path: string
  archive_filename: string
  item_count: number
  file_count: number
  byte_size: number
}

export type LegacyV2ExportReport = {
  storage_path: string
  filepool_path: string
  out_dir: string
  exported_at: string
  legacy_item_count: number
  legacy_tag_count: number
  archive_count: number
  archives: LegacyV2ExportedArchive[]
  warnings: string[]
  duration_ms: number
}

export type ExportLegacyV2Options = {
  storage_path: string
  /** Defaults to `<storage_path>/files`. */
  filepool_path?: string
  out_dir: string
  /** Export only the tree of this item (resolved to its top-level root). */
  root_id?: number
  /** Defaults to the current time (ISO string). */
  exported_at?: string
  log?: (message: string) => void
}

async function preflight_legacy_files(
  filepool_path: string,
  file_ids: Iterable<string>,
): Promise<void> {
  for (const file_id of new Set(file_ids)) {
    const file_path = legacy_file_pool_file_path(filepool_path, file_id)
    let stat: Awaited<ReturnType<typeof fs.stat>>
    try {
      stat = await fs.stat(file_path)
    } catch {
      throw new Error(
        `缺少被引用的 legacy 文件（FileID=${JSON.stringify(file_id)}, path=${file_path}）`,
      )
    }
    if (!stat.isFile()) {
      throw new Error(
        `被引用的 legacy 路径不是普通文件（FileID=${JSON.stringify(file_id)}, path=${file_path}）`,
      )
    }
  }
}

async function write_repo_archive_tar({
  archive_path,
  structure,
  file_ids,
  filepool_path,
  mtime_seconds,
}: {
  archive_path: string
  structure: RepoArchiveStructureV2
  file_ids: readonly string[]
  filepool_path: string
  mtime_seconds: number
}): Promise<number> {
  const entries: TarEntry[] = [
    {
      name: REPO_EXPORT_STRUCTURE_PATH,
      data: new Blob([JSON.stringify(structure, null, 2)], { type: 'application/json' }),
      birth_time: mtime_seconds,
      mtime: mtime_seconds,
    },
    {
      name: `${REPO_EXPORT_FILE_POOL_DIR}/`,
      data: new Blob(),
      birth_time: mtime_seconds,
      mtime: mtime_seconds,
      kind: 'directory',
    },
  ]

  for (const file_id of file_ids) {
    const source_path = legacy_file_pool_file_path(filepool_path, file_id)
    let bytes: Buffer
    try {
      bytes = await fs.readFile(source_path)
    } catch (error) {
      throw new Error(
        `读取 legacy 文件失败（FileID=${JSON.stringify(file_id)}, path=${source_path}）：` +
          `${error instanceof Error ? error.message : String(error)}`,
      )
    }
    entries.push({
      name: archive_file_pool_path(file_id),
      data: new Blob([new Uint8Array(bytes)]),
      birth_time: mtime_seconds,
      mtime: mtime_seconds,
    })
  }

  const blob = create_tar(entries)
  const buffer = Buffer.from(await blob.arrayBuffer())
  const temp_path = `${archive_path}.tmp-${process.pid}-${Date.now()}`
  await fs.writeFile(temp_path, buffer)
  try {
    await fs.rename(temp_path, archive_path)
  } catch (error) {
    await fs.rm(temp_path, { force: true }).catch(() => {})
    throw error
  }
  return buffer.byteLength
}

/**
 * Read an old v2 storage and write one archive-v2 `.repo.tar` per top-level
 * root (or only the selected root's tree). Files are read from the legacy
 * split file pool; old FileIDs are kept as file_pool entry names and the v3
 * importer turns their bytes into content-addressed blob ids.
 */
export async function export_legacy_v2_archives(
  options: ExportLegacyV2Options,
): Promise<LegacyV2ExportReport> {
  const started_at = Date.now()
  const storage_path = path.resolve(options.storage_path)
  const filepool_path = path.resolve(
    options.filepool_path ?? path.join(storage_path, 'files'),
  )
  const out_dir = path.resolve(options.out_dir)
  const exported_at = options.exported_at ?? new Date().toISOString()
  const exported_ms = Date.parse(exported_at)
  if (!Number.isFinite(exported_ms)) {
    throw new Error(`exported_at 不是合法日期: ${JSON.stringify(exported_at)}`)
  }
  const mtime_seconds = Math.floor(exported_ms / 1000)
  const log = options.log ?? (() => {})

  log(`读取 legacy v2 storage: ${storage_path}`)
  const storage = await load_legacy_v2_storage(storage_path)
  const trees = plan_legacy_v2_export_trees(storage.items, options.root_id)

  const warnings: string[] = []
  if (
    options.root_id !== undefined
    && trees.length === 1
    && trees[0]!.root.id !== options.root_id
  ) {
    warnings.push(
      `Item(id=${options.root_id}) 不是顶层 root，已导出其顶层祖先 Item(id=${trees[0]!.root.id}) 的整棵树`,
    )
  }

  const built = trees.map(tree => ({
    tree,
    built: build_legacy_v2_archive_structure({
      root: tree.root,
      items: tree.items,
      tags: storage.tags,
      exported_at,
    }),
  }))

  // Verify every referenced legacy file exists before writing any archive so
  // a missing file cannot leave a partially exported directory behind.
  await preflight_legacy_files(
    filepool_path,
    built.flatMap(entry => entry.built.file_ids),
  )

  if (built.length === 0) {
    warnings.push('item-pool 为空，没有生成归档')
  }
  if (built.length > 0) {
    await fs.mkdir(out_dir, { recursive: true })
  }

  const used_names = new Set<string>()
  const archives: LegacyV2ExportedArchive[] = []
  for (const { tree, built: archive } of built) {
    const archive_filename = make_unique_legacy_archive_filename(tree.root.title, used_names)
    const archive_path = path.join(out_dir, archive_filename)
    log(`写入归档: ${archive_path}`)
    const byte_size = await write_repo_archive_tar({
      archive_path,
      structure: archive.structure,
      file_ids: archive.file_ids,
      filepool_path,
      mtime_seconds,
    })
    const root_item = archive.structure.items[0]!
    archives.push({
      root_id: tree.root.id,
      root_key: archive.structure.root,
      root_title: tree.root.title,
      root_role: root_item.role,
      root_kind: root_item.kind,
      archive_path,
      archive_filename,
      item_count: archive.structure.items.length,
      file_count: archive.file_ids.length,
      byte_size,
    })
  }

  return {
    storage_path,
    filepool_path,
    out_dir,
    exported_at,
    legacy_item_count: storage.items.length,
    legacy_tag_count: storage.tags.length,
    archive_count: archives.length,
    archives,
    warnings,
    duration_ms: Date.now() - started_at,
  }
}
