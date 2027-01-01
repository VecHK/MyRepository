import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { backup } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import type { Attributes } from '../../shared/attributes'
import { formatBlobId, parseBlobId, publicTextureIds } from '../../shared/blob-id'
import type { BlobMeta, ItemRole } from '../../shared/item'
import { blob_metadata_for_file, image_blob_metadata, sha256_buffer } from '../blobs'
import { uuidToBytes } from '../item-identity'
import { BlobService } from '../blob-service'
import { BlobHealth } from '../blob-health'
import {
  BlobStore,
  assert_no_blob_location_conflicts,
  is_path_inside,
  rebase_blob_storage_for_staging,
  type BlobStorageConfig,
} from '../blob-store'
import {
  check_v3_database,
  ensure_schema_objects,
  initialize_v3_database,
  open_v3_database,
  with_v3_transaction,
  type V3Database,
} from '../db'
import { V3_STORAGE_VERSION } from '../schema'
import { EMPTY_BLOB_PACK_CONFIG, type BlobPackConfig } from '../pack/config'
import { signature_of } from '../pack/files'
import { acquireStorageLock, type StorageLock } from '../storage-lock'
import {
  create_v3_storage,
  read_v3_version,
  v3_paths,
} from '../storage'
import {
  collect_tag_reference_ids_from_attributes,
  rewrite_tag_ids_in_attributes,
} from '../tag-id-rewrite'
import { rewrite_book_texture_attributes } from './book-texture'
import { RepoArchiveError, error_message } from './errors'
import { ARCHIVE_FILE_POOL_PREFIX } from './path-safety'
import {
  parse_repo_archive_structure,
  type RepoArchiveItem,
  type RepoArchiveStructure,
  type RepoArchiveTag,
} from './schema'
import {
  collect_entry_bytes,
  drain_entry,
  iterate_repo_archive_entries,
} from './tar-reader'
import {
  validate_repo_archive_structure,
  type ValidatedArchive,
} from './validate'

export type RepoImportMode = 'fresh' | 'append'

export type RepoStorageCounts = {
  items: number
  tags: number
  item_tags: number
  blobs: number
  item_thumbnails: number
}

export type ImportRepoArchiveOptions = {
  archive_path: string
  /**
   * Target directory for the v3 storage. Absent/empty targets are created;
   * an existing v3 storage is appended to (never overwritten in place).
   */
  storage_path: string
  /** Epoch ms used as blobs.create_date; defaults to Date.now(). */
  now?: number
  log?: (message: string) => void
  /** Destination mapping for imported source blobs. */
  blob_storage: BlobStorageConfig
  /** Newly written source blobs follow the same Pack config as the server. */
  blob_pack?: BlobPackConfig
}

export type ImportRepoArchivesOptions = {
  archive_paths: readonly string[]
  /** Same target semantics as ImportRepoArchiveOptions. */
  storage_path: string
  now?: number
  log?: (message: string) => void
  blob_storage: BlobStorageConfig
  blob_pack?: BlobPackConfig
}

/** Per-archive content metrics (independent of the target storage state). */
export type RepoImportArchiveReport = {
  archive_path: string
  exported_at: string
  root_key: string
  root_item_id: number
  item_count: number
  items_by_role: ArchiveRoleCounts
  tag_count: number
  item_tag_count: number
  archive_file_count: number
  blob_count: number
  blob_bytes: number
  deduped_file_count: number
  cover_reference_count: number
  book_texture_item_count: number
  book_texture_file_ref_count: number
  unreferenced_files: string[]
  warnings: string[]
}

export type RepoImportReport = RepoImportArchiveReport & {
  storage_path: string
  mode: RepoImportMode
  new_tag_count: number
  new_blob_count: number
  new_blob_bytes: number
  storage_counts: RepoStorageCounts
  duration_ms: number
}

export type RepoImportBatchReport = {
  storage_path: string
  archive_paths: string[]
  archive_count: number
  mode: RepoImportMode
  item_count: number
  items_by_role: ArchiveRoleCounts
  /** Distinct tags represented by the archives (all archives carry all tags). */
  tag_count: number
  /** Tags actually inserted (0 for repeated identical all-tags on append). */
  new_tag_count: number
  item_tag_count: number
  archive_file_count: number
  /** Distinct blobs referenced by the archives (including pre-existing ones). */
  blob_count: number
  /** Blobs actually inserted (deduped by content hash). */
  new_blob_count: number
  blob_bytes: number
  new_blob_bytes: number
  deduped_file_count: number
  cover_reference_count: number
  book_texture_item_count: number
  book_texture_file_ref_count: number
  unreferenced_files: string[]
  archives: RepoImportArchiveReport[]
  storage_counts: RepoStorageCounts
  warnings: string[]
  duration_ms: number
}

type ArchiveScan = {
  structure: RepoArchiveStructure
  archive_file_sizes: Map<string, number>
}

type ScannedArchive = ArchiveScan & {
  archive_path: string
  validated: ValidatedArchive
}

type Identity = { global_id: string | null; alias: string | null }

function identity(row: RepoArchiveItem | RepoArchiveTag): Identity {
  return 'global_id' in row
    ? { global_id: row.global_id, alias: row.alias }
    : { global_id: null, alias: null }
}

type ItemInsertRow = Identity & {
  id: number
  role: ItemRole
  kind: string | null
  title: string
  name_key: string | null
  attributes_json: string
  parent_id: number | null
  order_index: number | null
  blob_id: string | null
  release_date: number | null
  create_date: number
  update_date: number
}


type ItemTagInsertRow = {
  item_id: number
  tag_id: number
  position: number
}

type MergedTag = Identity & {
  archive_index: number
  source_id: number
  name: string
  name_key: string
  attributes: RepoArchiveTag['attributes']
}

type ResolvedTag = MergedTag & {
  id: number
}

type ArchiveInsertPlan = {
  items: ItemInsertRow[]
  item_tags: ItemTagInsertRow[]
  archive_blobs: Map<string, BlobMeta>
  book_texture_item_count: number
  book_texture_file_ref_count: number
  cover_reference_count: number
}

type ExistingTagRow = {
  id: number
  name: string
  name_key: string
  attributes: unknown
}

type ExistingDbState = {
  counts: RepoStorageCounts
  item_ids: Set<number>
  high_water: number
  tags_by_key: Map<string, ExistingTagRow>
  blobs_by_id: Map<string, BlobMeta>
  tag_reference_ids: Set<number>
}

type TargetInspection =
  | { kind: 'absent' }
  | { kind: 'empty' }
  | { kind: 'v3' }

function to_epoch_ms(value: string | null, field: string): number | null {
  if (value === null) {
    return null
  }
  const ms = Date.parse(value)
  if (!Number.isSafeInteger(ms)) {
    throw new RepoArchiveError('invalid_schema', `${field} 不是可解析的日期: ${JSON.stringify(value)}`)
  }
  return ms
}

function decode_structure_json(bytes: Buffer): unknown {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch (error) {
    throw new RepoArchiveError('invalid_json', `structure.json 不是合法的 UTF-8 文本：${error_message(error)}`)
  }
  try {
    return JSON.parse(text) as unknown
  } catch (error) {
    throw new RepoArchiveError('invalid_json', `structure.json 不是合法的 JSON：${error_message(error)}`)
  }
}

async function scan_archive(archive_path: string): Promise<ArchiveScan> {
  let structure_bytes: Buffer | null = null
  const archive_file_sizes = new Map<string, number>()

  for await (const entry of iterate_repo_archive_entries(archive_path)) {
    if (entry.kind === 'structure') {
      structure_bytes = await collect_entry_bytes(entry.stream, entry.size)
      continue
    }
    if (entry.kind === 'file') {
      archive_file_sizes.set(entry.name, entry.size)
      await drain_entry(entry.stream)
      continue
    }
    await drain_entry(entry.stream)
  }

  if (structure_bytes === null) {
    throw new RepoArchiveError('invalid_archive', '归档缺少 structure.json')
  }

  const structure = parse_repo_archive_structure(decode_structure_json(structure_bytes))
  return { structure, archive_file_sizes }
}

function blob_meta_score(meta: BlobMeta): number {
  return (
    (meta.width !== null && meta.height !== null ? 2 : 0)
    + (meta.mime.startsWith('image/') ? 1 : 0)
  )
}

function merge_blob_meta(target: Map<string, BlobMeta>, candidate: BlobMeta): void {
  const existing = target.get(candidate.id)
  if (existing === undefined || blob_meta_score(candidate) > blob_meta_score(existing)) {
    target.set(candidate.id, candidate)
  }
}

type ArchiveRoleCounts = Record<RepoArchiveItem['role'], number>

function role_counts(items: readonly { item: RepoArchiveItem }[]): ArchiveRoleCounts {
  const counts: ArchiveRoleCounts = { entity: 0, image: 0, file: 0 }
  for (const entry of items) {
    counts[entry.item.role] += 1
  }
  return counts
}

function add_role_counts(
  target: ArchiveRoleCounts,
  source: Readonly<ArchiveRoleCounts>,
): void {
  target.entity += source.entity
  target.image += source.image
  target.file += source.file
}

function archive_local_warnings(validated: ValidatedArchive): string[] {
  const warnings: string[] = []
  if (validated.unreferenced_file_paths.length > 0) {
    warnings.push(
      `file_pool 中有 ${validated.unreferenced_file_paths.length} 个未被引用的文件，` +
        '已作为无引用 blob 一并导入（可由 GC 回收）',
    )
  }
  return warnings
}

type IngestResult = {
  archive_path_to_blob: Map<string, BlobMeta>
  archive_blobs: Map<string, BlobMeta>
}

async function ingest_archive_files(
  archive: ScannedArchive,
  blobs: BlobService,
  existing_blobs_by_id: ReadonlyMap<string, BlobMeta>,
  new_blobs_by_id: Map<string, BlobMeta>,
  log: (message: string) => void,
  label: string,
  create_date: number,
): Promise<IngestResult> {
  const validated = archive.validated
  const image_owner_keys = new Map<string, string[]>()
  for (const validated_item of validated.items) {
    if (validated_item.item.role === 'image' && validated_item.item.file !== null) {
      const owners = image_owner_keys.get(validated_item.item.file) ?? []
      owners.push(validated_item.key)
      image_owner_keys.set(validated_item.item.file, owners)
    }
  }

  const archive_path_to_blob = new Map<string, BlobMeta>()
  const archive_blobs = new Map<string, BlobMeta>()
  const total = archive.archive_file_sizes.size
  let completed = 0
  log(`${label} 导入文件：0/${total}`)

  for await (const entry of iterate_repo_archive_entries(archive.archive_path)) {
    if (entry.kind !== 'file') {
      await drain_entry(entry.stream)
      continue
    }
    if (entry.file_id === null) {
      throw new RepoArchiveError('invalid_tar', `内部错误：文件条目缺少 FileID: ${entry.name}`)
    }
    const expected_size = archive.archive_file_sizes.get(entry.name)
    if (expected_size === undefined) {
      throw new RepoArchiveError('invalid_tar', `归档在两次读取之间发生了变化：出现文件 ${entry.name}`)
    }
    if (expected_size !== entry.size) {
      throw new RepoArchiveError('invalid_tar', `归档在两次读取之间发生了变化：${entry.name} 的大小不同`)
    }

    const bytes = await collect_entry_bytes(entry.stream, entry.size)
    // Explicit links inside arbitrary text cannot safely be rewritten.
    const expected_hash = parseBlobId(entry.file_id)
    if (expected_hash && await sha256_buffer(bytes) !== expected_hash) {
      throw new RepoArchiveError('invalid_file_reference', `文件内容与 Blob ID 不符: ${entry.name}`)
    }
    const owners = image_owner_keys.get(entry.name)
    let metadata: { mime: string; width: number | null; height: number | null }
    try {
      // Current exporters name file_pool entries after content-addressed blob
      // ids (no extension), so image detection must not rely on the fileName.
      // Try real image metadata first for every file; fall back to extension
      // based guessing only for non-image data.
      metadata = await image_blob_metadata(bytes)
    } catch (image_error) {
      if (owners !== undefined) {
        throw new RepoArchiveError(
          'invalid_file_reference',
          `Image Item(${owners.join(', ')}) 的文件无法读取图片元数据（${entry.file_id}）：${error_message(image_error)}`,
        )
      }
      metadata = await blob_metadata_for_file(bytes, entry.file_id)
    }

    const written = await blobs.write_bytes(bytes, metadata, 'source', { create_date })
    // A blob with this content hash may already exist in the target storage
    // (append mode) or in an earlier archive of this batch. Reuse the existing
    // row/metadata; never insert a second blob row.
    const effective = existing_blobs_by_id.get(written.id) ?? written
    if (!existing_blobs_by_id.has(written.id)) {
      merge_blob_meta(new_blobs_by_id, written)
    }
    archive_path_to_blob.set(entry.name, effective)
    merge_blob_meta(archive_blobs, effective)

    completed += 1
    log(`${label} 导入文件：${completed}/${total}`)
  }

  if (archive_path_to_blob.size !== total) {
    const missing = [...archive.archive_file_sizes.keys()]
      .filter(file_path => !archive_path_to_blob.has(file_path))
    throw new RepoArchiveError(
      'invalid_archive',
      '导入读取到的文件与第一次扫描不一致',
      missing.map(file_path => `缺少文件：${file_path}`),
    )
  }
  for (const [file_path, owners] of image_owner_keys) {
    if (!archive_path_to_blob.has(file_path)) {
      throw new RepoArchiveError(
        'invalid_file_reference',
        `Image Item(${owners.join(', ')}) 的 file 未在归档中找到: ${JSON.stringify(file_path)}`,
      )
    }
  }

  return { archive_path_to_blob, archive_blobs }
}

function archive_file_resolver(files: ReadonlyMap<string, BlobMeta>) {
  return (file_id: string) => {
    const hash = parseBlobId(file_id)
    if (!hash) return files.get(ARCHIVE_FILE_POOL_PREFIX + file_id)?.id
    return (files.get(ARCHIVE_FILE_POOL_PREFIX + formatBlobId(hash))
      ?? files.get(ARCHIVE_FILE_POOL_PREFIX + hash))?.id
  }
}

function build_archive_insert_plan(
  validated: ValidatedArchive,
  archive_path_to_blob: Map<string, BlobMeta>,
  tag_id_map: ReadonlyMap<number, number>,
  item_id_map: ReadonlyMap<number, number>,
): ArchiveInsertPlan {
  const resolve_blob_id = archive_file_resolver(archive_path_to_blob)

  const items: ItemInsertRow[] = []
  const item_tags: ItemTagInsertRow[] = []
  let book_texture_item_count = 0
  let book_texture_file_ref_count = 0
  let cover_reference_count = 0

  for (const validated_item of validated.items) {
    const item = validated_item.item
    const id = item_id_map.get(item.source_id)!

    // Ensure every role=image item resolves to an image blob with dimensions.
    if (item.role === 'image') {
      if (item.file === null) {
        throw new RepoArchiveError('invalid_graph', `Item(${item.key}) role=image 但缺少 file`)
      }
      const blob = archive_path_to_blob.get(item.file)
      if (
        blob === undefined
        || !blob.mime.startsWith('image/')
        || blob.width === null
        || blob.height === null
      ) {
        throw new RepoArchiveError(
          'invalid_file_reference',
          `Item(${item.key}) role=image 的 file 不是带尺寸的有效图片: ${JSON.stringify(item.file)}`,
        )
      }
    }

    const rewritten = rewrite_book_texture_attributes(
      item.attributes,
      item.key,
      resolve_blob_id,
    )
    if (rewritten.rewritten) {
      book_texture_item_count += 1
      book_texture_file_ref_count += validated_item.book_texture_file_ids.length
    }

    let blob_id: string | null = null
    if (item.file !== null) {
      const blob = archive_path_to_blob.get(item.file)
      if (blob === undefined) {
        throw new RepoArchiveError(
          'invalid_file_reference',
          `Item(${item.key}) 的 file 未在归档中找到: ${JSON.stringify(item.file)}`,
        )
      }
      blob_id = blob.id
    }
    if (item.cover !== null) {
      cover_reference_count += 1
    }

    let attributes_json: string
    try {
      attributes_json = JSON.stringify(rewrite_tag_ids_in_attributes(rewritten.attributes as unknown as Attributes, tag_id_map))
    } catch (error) {
      throw new RepoArchiveError(
        'invalid_schema',
        `Item(${item.key}) 的 attributes 无法序列化为 JSON：${error_message(error)}`,
      )
    }
    if (attributes_json === undefined) {
      throw new RepoArchiveError('invalid_schema', `Item(${item.key}) 的 attributes 无法序列化为 JSON`)
    }

    items.push({
      id,
      ...identity(item),
      role: item.role,
      kind: item.kind,
      title: item.title,
      name_key: null,
      attributes_json,
      parent_id: validated_item.parent_id === null ? null : item_id_map.get(validated_item.parent_id)!,
      order_index: validated_item.order_index,
      blob_id,
      release_date: to_epoch_ms(item.release_date, `Item(${item.key}).release_date`),
      create_date: to_epoch_ms(item.create_date, `Item(${item.key}).create_date`)!,
      update_date: to_epoch_ms(item.update_date, `Item(${item.key}).update_date`)!,
    })

    validated_item.tag_ids.forEach((tag_id, position) => {
      const mapped_tag_id = tag_id_map.get(tag_id)
      if (mapped_tag_id === undefined) {
        throw new RepoArchiveError(
          'invalid_graph',
          `Item(${item.key}) 引用了未分配的 Tag(source_id=${tag_id})`,
        )
      }
      item_tags.push({
        item_id: id,
        tag_id: mapped_tag_id,
        position,
      })
    })
  }

  const archive_blobs = new Map<string, BlobMeta>()
  for (const blob of archive_path_to_blob.values()) {
    merge_blob_meta(archive_blobs, blob)
  }

  return {
    items,
    item_tags,
    archive_blobs,
    book_texture_item_count,
    book_texture_file_ref_count,
    cover_reference_count,
  }
}

function assert_unique_archive_item_ids(scanned: readonly ScannedArchive[]): void {
  const owners = new Map<number, string>()
  const issues: string[] = []
  for (const archive of scanned) {
    for (const validated_item of archive.validated.items) {
      const previous = owners.get(validated_item.id)
      if (previous !== undefined) {
        issues.push(
          `Item source_id=${validated_item.id} 同时出现在多个归档中：` +
            `${JSON.stringify(previous)} 与 ${JSON.stringify(archive.archive_path)}`,
        )
      } else {
        owners.set(validated_item.id, archive.archive_path)
      }
    }
  }
  if (issues.length > 0) {
    throw new RepoArchiveError('invalid_graph', '多个归档之间存在重复的 Item source_id', issues)
  }
}

function comparable_tag_attributes(attributes: RepoArchiveTag['attributes']) {
  const { reference_count: _count, ...user } = attributes
  // Compare the public and stored forms of a typed FileID as one reference.
  if (user.book_texture !== undefined) {
    user.book_texture = publicTextureIds(user.book_texture) as typeof user.book_texture
  }
  return user
}

function merge_archive_tags(scanned: readonly ScannedArchive[]): MergedTag[] {
  const by_id = new Map<number, MergedTag>()
  const id_by_key = new Map<string, number>()
  const issues: string[] = []

  for (const [archive_index, archive] of scanned.entries()) {
    for (const tag of archive.validated.tags) {
      const attributes = comparable_tag_attributes(tag.attributes)
      const incoming = identity(tag)
      const previous = by_id.get(tag.source_id)
      if (previous !== undefined) {
        if (
          previous.name_key !== tag.name_key
          || previous.name !== tag.name
          || !isDeepStrictEqual(previous.attributes, attributes)
        ) {
          issues.push(
            `Tag(id=${tag.source_id}) 在不同归档中不一致：` +
              `已有 name=${JSON.stringify(previous.name)} name_key=${JSON.stringify(previous.name_key)}，` +
              `归档 ${JSON.stringify(archive.archive_path)} 中 name=${JSON.stringify(tag.name)} ` +
              `name_key=${JSON.stringify(tag.name_key)}`,
          )
        } else if (incoming.global_id !== null) {
          if (previous.global_id === null) Object.assign(previous, incoming)
          else if (previous.global_id !== incoming.global_id || previous.alias !== incoming.alias) {
            issues.push(`Tag(id=${tag.source_id}) 在不同归档中的 global_id 或 alias 不一致`)
          }
        }
        continue
      }
      const collision_id = id_by_key.get(tag.name_key)
      if (collision_id !== undefined && collision_id !== tag.source_id) {
        issues.push(
          `Tag name_key ${JSON.stringify(tag.name_key)} 同时对应 source_id ${collision_id} 与 ` +
            `${tag.source_id}（归档 ${JSON.stringify(archive.archive_path)}）`,
        )
        continue
      }
      by_id.set(tag.source_id, {
        ...incoming,
        archive_index,
        source_id: tag.source_id,
        name: tag.name,
        name_key: tag.name_key,
        attributes,
      })
      id_by_key.set(tag.name_key, tag.source_id)
    }
  }

  if (issues.length > 0) {
    throw new RepoArchiveError('invalid_graph', '多个归档的 Tag 定义冲突', issues)
  }
  return [...by_id.values()].sort((left, right) => left.source_id - right.source_id)
}

function check_import_identities(
  db: V3Database,
  scanned: readonly ScannedArchive[],
  tags: readonly MergedTag[],
  existing: ExistingDbState,
): void {
  const issues: string[] = []
  const by_uuid = db.prepare('SELECT id FROM items WHERE global_id = ?')
  const by_alias = db.prepare('SELECT id FROM items WHERE alias = ?')
  const uuids = new Set<string>()
  const aliases = new Set<string>()
  function check({ global_id, alias }: Identity, merge_id?: number) {
    if (global_id !== null) {
      const owner = by_uuid.get(uuidToBytes(global_id))
      if (uuids.has(global_id) || (owner && owner.id !== merge_id)) {
        issues.push(`global_id 冲突: ${global_id}`)
      }
      uuids.add(global_id)
    }
    if (alias !== null) {
      const owner = by_alias.get(alias)
      if (aliases.has(alias) || (owner && owner.id !== merge_id)) {
        issues.push(`alias 冲突: ${alias}`)
      }
      aliases.add(alias)
    }
  }
  for (const archive of scanned) {
    for (const validated_item of archive.validated.items) {
      check(identity(validated_item.item))
      // v2 has no stable UUID to distinguish a local collision from reimport.
      if (archive.structure.version === 2 && existing.item_ids.has(validated_item.id)) {
        issues.push(
          `Item source_id=${validated_item.id} 已存在于目标 storage（归档 ${JSON.stringify(archive.archive_path)}）`,
        )
      }
    }
  }
  // Each archive includes all tags. An identical tag may already be bound
  // to the matching target row, never to another content item or tag.
  for (const tag of tags) check(tag, existing.tags_by_key.get(tag.name_key)?.id)
  if (issues.length > 0) {
    throw new RepoArchiveError('invalid_graph', '归档 Item 身份冲突', issues)
  }
}

function resolve_import_ids(
  merged: readonly MergedTag[],
  existing: ExistingDbState,
  scanned: readonly ScannedArchive[],
) {
  const issues: string[] = []
  const new_tags: ResolvedTag[] = []
  const tag_ids = new Map<number, number>()
  const item_ids = new Map<number, number>()

  const used_item_ids = new Set(existing.item_ids)
  const referenced_tag_ids = new Set(existing.tag_reference_ids)
  let next = existing.high_water + 1
  for (const archive of scanned) {
    for (const validated_item of archive.validated.items) {
      used_item_ids.add(validated_item.id)
      next = Math.max(next, validated_item.id + 1)
      for (const id of collect_tag_reference_ids_from_attributes(validated_item.item.attributes)) {
        referenced_tag_ids.add(id)
      }
    }
  }
  for (const tag of merged) {
    for (const id of collect_tag_reference_ids_from_attributes(tag.attributes)) referenced_tag_ids.add(id)
  }
  // Explicit INSERTs bypass AUTOINCREMENT. Even a vacant id at or below
  // sqlite_sequence may still be referenced by a bookmark or a tombstone.
  const reserved_tags = new Set(merged.map(tag => tag.source_id))
  function allocate() {
    while (used_item_ids.has(next) || referenced_tag_ids.has(next) || reserved_tags.has(next)) next++
    if (!Number.isSafeInteger(next)) throw new RepoArchiveError('invalid_graph', 'ItemID 超出安全整数范围')
    return next++
  }
  for (const archive of scanned) {
    for (const { id } of archive.validated.items) {
      const resolved = id <= existing.high_water ? allocate() : id
      item_ids.set(id, resolved)
      used_item_ids.add(resolved)
    }
  }

  for (const tag of merged) {
    const existing_by_key = existing.tags_by_key.get(tag.name_key)
    if (existing_by_key !== undefined) {
      if (
        existing_by_key.name_key !== tag.name_key
        || existing_by_key.name !== tag.name
        || !isDeepStrictEqual(existing_by_key.attributes, tag.attributes)
      ) {
        issues.push(
          `与目标 storage 现有 Tag 不一致：Tag name_key ${JSON.stringify(tag.name_key)} ` +
            `已存在（id=${existing_by_key.id}），归档 Tag(source_id=${tag.source_id}) 的 name 或 attributes 不同`,
        )
      } else {
        tag_ids.set(tag.source_id, existing_by_key.id)
      }
      continue
    }

    // Legacy TagIDs occupied a separate namespace and can collide with items.
    const resolved_id = tag.source_id <= existing.high_water || used_item_ids.has(tag.source_id)
      || existing.tag_reference_ids.has(tag.source_id) ? allocate() : tag.source_id
    used_item_ids.add(resolved_id)
    const resolved: ResolvedTag = { ...tag, id: resolved_id }
    tag_ids.set(tag.source_id, resolved.id)
    new_tags.push(resolved)
  }

  if (issues.length > 0) {
    throw new RepoArchiveError('invalid_graph', '归档 Tag 与目标 storage 现有 Tag 冲突', issues)
  }
  return { new_tags, tag_ids, item_ids }
}

function insert_batch_into_database(
  db: V3Database,
  new_blobs: readonly BlobMeta[],
  new_tag_items: readonly ItemInsertRow[],
  plans: readonly ArchiveInsertPlan[],
  blob_create_date: number,
): void {
  try {
    with_v3_transaction(db, () => {
      const insert_blob = db.prepare(
        'INSERT OR IGNORE INTO blobs (id, size, mime, width, height, create_date) VALUES (?, ?, ?, ?, ?, ?)',
      )
      for (const blob of new_blobs) {
        insert_blob.run(
          blob.id,
          blob.size,
          blob.mime,
          blob.width,
          blob.height,
          blob_create_date,
        )
      }

      const insert_item = db.prepare(
        'INSERT INTO items (id, global_id, alias, role, kind, title, name_key, attributes, parent_id, order_index, ' +
          'blob_id, release_date, create_date, update_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      function insert(item: ItemInsertRow) {
        insert_item.run(
          item.id,
          uuidToBytes(item.global_id ?? randomUUID()),
          item.alias,
          item.role,
          item.kind,
          item.title,
          item.name_key,
          item.attributes_json,
          item.parent_id,
          item.order_index,
          item.blob_id,
          item.release_date,
          item.create_date,
          item.update_date,
        )
      }
      for (const plan of plans) plan.items.forEach(insert)
      new_tag_items.forEach(insert)

      const insert_item_tag = db.prepare(
        'INSERT INTO item_tags (item_id, tag_id, position) VALUES (?, ?, ?)',
      )
      for (const plan of plans) {
        // Imported bytes can also be an old orphan reused by content hash.
        const reset = db.prepare('DELETE FROM blob_unreferenced WHERE blob_id=?')
        const refresh = db.prepare('INSERT OR IGNORE INTO blob_changed VALUES(?)')
        for (const id of plan.archive_blobs.keys()) {
          reset.run(id)
          refresh.run(id)
        }
        for (const item_tag of plan.item_tags) {
          insert_item_tag.run(item_tag.item_id, item_tag.tag_id, item_tag.position)
        }
      }
    })
  } catch (error) {
    if (error instanceof RepoArchiveError) {
      throw error
    }
    throw new RepoArchiveError('database_error', `写入 SQLite 失败：${error_message(error)}`)
  }
}

function read_storage_counts(db: V3Database): RepoStorageCounts {
  const count = (table: 'item_tags' | 'blobs' | 'item_thumbnails'): number => {
    const row = db.prepare(`SELECT count(*) AS count FROM ${table}`).get() as { count: number }
    return Number(row.count)
  }
  return {
    items: Number((db.prepare(`SELECT count(*) AS count FROM items WHERE role <> 'tag'`).get() as { count: number }).count),
    tags: Number((db.prepare(`SELECT count(*) AS count FROM items WHERE role = 'tag'`).get() as { count: number }).count),
    item_tags: count('item_tags'),
    blobs: count('blobs'),
    item_thumbnails: count('item_thumbnails'),
  }
}

function load_existing_db_state(db: V3Database): ExistingDbState {
  const counts = read_storage_counts(db)
  const high_water = Number(db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'items'").get()?.seq ?? 0)
  const item_ids = new Set(
    (db.prepare('SELECT id FROM items').all() as Array<{ id: number }>)
      .map(row => Number(row.id)),
  )

  const tags_by_key = new Map<string, ExistingTagRow>()
  for (const row of db.prepare(
    `SELECT id, title, name_key, attributes FROM items WHERE role = 'tag'`,
  ).all() as Array<{ id: number; title: string; name_key: string; attributes: string }>) {
    const parsed = comparable_tag_attributes(JSON.parse(row.attributes))
    const tag: ExistingTagRow = {
      id: Number(row.id),
      name: row.title,
      name_key: row.name_key,
      attributes: parsed,
    }
    tags_by_key.set(tag.name_key, tag)
  }

  const blobs_by_id = new Map<string, BlobMeta>()
  for (const row of db.prepare(
    'SELECT id, size, mime, width, height FROM blobs',
  ).all() as Array<{ id: string; size: number; mime: string; width: number | null; height: number | null }>) {
    blobs_by_id.set(row.id, {
      id: row.id,
      size: Number(row.size),
      mime: row.mime,
      width: row.width === null ? null : Number(row.width),
      height: row.height === null ? null : Number(row.height),
    })
  }

  const tag_reference_ids = new Set<number>()
  for (const row of db.prepare(
    `SELECT attributes FROM items`,
  ).all() as Array<{ attributes: string }>) {
    try {
      for (const id of collect_tag_reference_ids_from_attributes(JSON.parse(row.attributes) as Attributes)) {
        tag_reference_ids.add(id)
      }
    } catch {
      // attributes are validated on write; ignore an unreadable row rather than
      // blocking Tag id allocation for unrelated data.
    }
  }

  return { counts, item_ids, high_water, tags_by_key, blobs_by_id, tag_reference_ids }
}

function verify_database(db: V3Database, expected: RepoStorageCounts): void {
  const actual = read_storage_counts(db)
  const issues: string[] = []
  for (const key of ['items', 'tags', 'item_tags', 'blobs', 'item_thumbnails'] as const) {
    if (actual[key] !== expected[key]) {
      issues.push(`${key} 行数不符：期望 ${expected[key]}，实际 ${actual[key]}`)
    }
  }

  const bad_reference_counts = db.prepare(`
    SELECT i.id
    FROM items i
    WHERE i.role = 'tag'
      AND json_extract(i.attributes, '$.reference_count')
          <> (SELECT count(*) FROM item_tags it WHERE it.tag_id = i.id)
  `).all() as Array<{ id: number }>
  if (bad_reference_counts.length > 0) {
    issues.push(`reference_count 不一致：${bad_reference_counts.slice(0, 5).map(row => row.id).join(', ')}`)
  }

  const check = check_v3_database(db)
  for (const violation of check.foreign_key_violations) {
    issues.push(`foreign_key_check 失败：${JSON.stringify(violation)}`)
  }
  if (check.integrity.length === 0 || check.integrity.some(row => row !== 'ok')) {
    issues.push(`integrity_check 失败：${check.integrity.join('; ')}`)
  }

  if (issues.length > 0) {
    throw new RepoArchiveError('integrity_check_failed', '导入后数据库校验失败', issues)
  }
}

async function inspect_target(storage_path: string): Promise<TargetInspection> {
  let stat: Awaited<ReturnType<typeof fs.lstat>>
  try {
    stat = await fs.lstat(storage_path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { kind: 'absent' }
    }
    throw error
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new RepoArchiveError(
      'invalid_target',
      `目标 storage 已存在且不是普通目录: ${storage_path}`,
    )
  }
  const entries = await fs.readdir(storage_path)
  if (entries.length === 0) {
    return { kind: 'empty' }
  }
  if (!entries.includes('version.json')) {
    throw new RepoArchiveError(
      'target_not_empty',
      `目标 storage 非空且不是当前支持的 v3 存储，拒绝覆盖: ${storage_path}`,
    )
  }

  const paths = v3_paths(storage_path)
  let version: number | null
  try {
    version = read_v3_version(storage_path)
  } catch (error) {
    throw new RepoArchiveError(
      'invalid_target',
      `目标 storage 的 version.json 无法读取：${error_message(error)}`,
    )
  }
  if (version !== V3_STORAGE_VERSION) {
    throw new RepoArchiveError(
      'invalid_target',
      `目标 storage 的版本是 v${String(version)}，不是当前支持的 v4；只支持新建或向已有 v3 存储追加`,
    )
  }
  let db_exists = false
  try {
    db_exists = (await fs.stat(paths.db_path)).isFile()
  } catch {
    db_exists = false
  }
  if (!db_exists) {
    throw new RepoArchiveError(
      'invalid_target',
      `目标 v3 storage 缺少 myrepository.db: ${paths.db_path}`,
    )
  }

  let db: V3Database | null = null
  try {
    db = open_v3_database(paths.db_path)
    ensure_schema_objects(db)
  } catch (error) {
    throw new RepoArchiveError(
      'invalid_target',
      `目标 v3 storage 无法打开或 schema 不完整：${error_message(error)}`,
    )
  } finally {
    if (db !== null) {
      try {
        db.close()
      } catch {
        // best-effort
      }
    }
  }
  return { kind: 'v3' }
}

/**
 * Build the append staging directory as a copy of the existing v3 storage.
 * The database is copied with SQLite's backup API (WAL-safe); blobs are
 * hardlinked/copied. The target itself is never modified.
 */
async function clone_v3_storage_for_append(
  target_storage_path: string,
  staging_storage_path: string,
): Promise<V3Database> {
  const target_paths = v3_paths(target_storage_path)
  const staging_paths = v3_paths(staging_storage_path)

  const source_db = open_v3_database(target_paths.db_path)
  try {
    await backup(source_db, staging_paths.db_path)
  } finally {
    source_db.close()
  }

  // Copy every non-database entry. Blob roots that live inside the storage
  // (for example the default ./storage/blobs) are thereby cloned too; blob
  // roots outside storage stay shared and are never copied here.
  const entries = await fs.readdir(target_storage_path, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.name === 'myrepository.db' || entry.name.startsWith('myrepository.db-')) {
      continue
    }
    await fs.cp(
      path.join(target_storage_path, entry.name),
      path.join(staging_storage_path, entry.name),
      { recursive: true, force: true, filter: source => path.basename(source) !== 'LOCK' },
    )
  }

  const db = open_v3_database(staging_paths.db_path)
  try {
    // Re-creates/validates the schema for the copied database.
    initialize_v3_database(db)
    await refresh_copied_gc_state(db, target_storage_path, staging_storage_path)
  } catch (error) {
    try { db.close() } catch {}
    throw error
  }
  return db
}

/**
 * Internal Blob roots are copied into staging and renamed into place, so their
 * directory identities change while the stored GC snapshot still points at the
 * final root paths. Re-map identities and file signatures to the copied tree;
 * otherwise the next scan sees "storage location replaced" (or resets every
 * unreferenced clock) after an otherwise successful append.
 */
async function refresh_copied_gc_state(
  db: V3Database,
  storage_path: string,
  staging_path: string,
): Promise<void> {
  const state_row = db.prepare('SELECT roots FROM blob_gc_state WHERE id = 1').get() as
    { roots?: string } | undefined
  if (typeof state_row?.roots === 'string') {
    let roots: Array<{ root: string; purpose: string; identity: string }> | null = null
    try {
      roots = JSON.parse(state_row.roots) as Array<{ root: string; purpose: string; identity: string }>
    } catch {
      roots = null
    }
    if (Array.isArray(roots)) {
      let changed = false
      const next: typeof roots = []
      for (const entry of roots) {
        if (!is_path_inside(storage_path, entry.root)) {
          next.push(entry)
          continue
        }
        const staged_root = path.join(
          staging_path,
          path.relative(path.resolve(storage_path), path.resolve(entry.root)),
        )
        try {
          const info = await fs.lstat(staged_root, { bigint: true })
          if (!info.isDirectory()) {
            next.push(entry)
            continue
          }
          const identity = `${info.dev}:${info.ino}`
          if (identity !== entry.identity) changed = true
          next.push({ ...entry, identity })
        } catch {
          next.push(entry)
        }
      }
      if (changed) {
        db.prepare('UPDATE blob_gc_state SET roots = ? WHERE id = 1').run(JSON.stringify(next))
      }
    }
  }

  const files = db.prepare('SELECT root, blob_id, signature FROM blob_gc_files')
    .all() as Array<{ root: string; blob_id: string; signature: string }>
  const update = db.prepare('UPDATE blob_gc_files SET signature = ? WHERE root = ? AND blob_id = ?')
  for (const file of files) {
    if (file.root === '' || !is_path_inside(storage_path, file.root)) continue
    const staged_root = path.join(
      staging_path,
      path.relative(path.resolve(storage_path), path.resolve(file.root)),
    )
    const staged_file = path.join(
      staged_root,
      file.blob_id.slice(0, 2),
      file.blob_id.slice(2, 4),
      file.blob_id,
    )
    try {
      const info = await fs.lstat(staged_file, { bigint: true })
      if (!info.isFile()) continue
      update.run(signature_of(info), file.root, file.blob_id)
    } catch {
      // Leave the stale signature; the next scan will classify the missing file.
    }
  }
}

function pick_backup_path(storage_path: string): string {
  const parent = path.dirname(storage_path)
  const base = path.basename(storage_path)
  return path.join(
    parent,
    `.${base}.pre-import-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
  )
}

async function commit_fresh_staging(
  staging_path: string,
  storage_path: string,
): Promise<string[]> {
  const state = await inspect_target(storage_path)
  if (state.kind === 'absent') {
    await fs.rename(staging_path, storage_path)
    return []
  }
  if (state.kind === 'empty') {
    await fs.rmdir(storage_path)
    await fs.rename(staging_path, storage_path)
    return []
  }
  throw new RepoArchiveError(
    'target_not_empty',
    `目标 storage 在导入期间出现内容，拒绝覆盖: ${storage_path}`,
  )
}

async function commit_append_staging(
  staging_path: string,
  storage_path: string,
): Promise<string[]> {
  const state = await inspect_target(storage_path)
  if (state.kind !== 'v3') {
    throw new RepoArchiveError(
      'invalid_target',
      `目标 storage 在导入期间发生了变化，已取消追加: ${storage_path}`,
    )
  }
  const backup_path = pick_backup_path(storage_path)
  await fs.rename(storage_path, backup_path)
  try {
    await fs.rename(staging_path, storage_path)
  } catch (error) {
    try {
      await fs.rename(backup_path, storage_path)
    } catch (restore_error) {
      throw new RepoArchiveError(
        'invalid_target',
        `切换 staging 失败，且无法还原原 storage。原 storage 位于 ${backup_path}：` +
          `${error_message(error)}；还原失败：${error_message(restore_error)}`,
      )
    }
    throw error
  }
  const warnings: string[] = []
  try {
    await fs.rm(backup_path, { recursive: true, force: true })
  } catch (error) {
    warnings.push(`旧 storage 备份未能删除（可手动清理）: ${backup_path}：${error_message(error)}`)
  }
  return warnings
}

function build_archive_report(
  archive: ScannedArchive,
  plan: ArchiveInsertPlan,
  ingest: IngestResult,
): RepoImportArchiveReport {
  let blob_bytes = 0
  for (const blob of ingest.archive_blobs.values()) {
    blob_bytes += blob.size
  }
  const archive_file_count = archive.archive_file_sizes.size
  return {
    archive_path: archive.archive_path,
    exported_at: archive.structure.exported_at,
    root_key: archive.structure.root,
    root_item_id: plan.items[0]!.id, // validated DFS pre-order, after local ID remapping
    item_count: archive.validated.items.length,
    items_by_role: role_counts(archive.validated.items),
    tag_count: archive.validated.tags.length,
    item_tag_count: plan.item_tags.length,
    archive_file_count,
    blob_count: ingest.archive_blobs.size,
    blob_bytes,
    deduped_file_count: archive_file_count - ingest.archive_blobs.size,
    cover_reference_count: plan.cover_reference_count,
    book_texture_item_count: plan.book_texture_item_count,
    book_texture_file_ref_count: plan.book_texture_file_ref_count,
    unreferenced_files: archive.validated.unreferenced_file_paths,
    warnings: archive_local_warnings(archive.validated),
  }
}

export async function import_repo_archives(
  options: ImportRepoArchivesOptions,
): Promise<RepoImportBatchReport> {
  const lock = await acquireStorageLock(options.storage_path, options.blob_storage, 'import')
  try {
    return await import_locked(options, lock)
  } finally {
    lock.release()
  }
}

async function import_locked(
  options: ImportRepoArchivesOptions, lock: StorageLock,
): Promise<RepoImportBatchReport> {
  const started_at = Date.now()
  const storage_path = path.resolve(options.storage_path)
  const archive_paths = options.archive_paths.map(archive_path => path.resolve(archive_path))
  const log = options.log ?? (() => {})
  const import_time = options.now ?? started_at
  if (!Number.isSafeInteger(import_time)) {
    throw new RepoArchiveError('invalid_archive', 'now 必须是整数毫秒时间戳')
  }
  if (archive_paths.length === 0) {
    throw new RepoArchiveError('invalid_archive', '至少需要一个归档路径')
  }

  const target = await inspect_target(storage_path)
  const mode: RepoImportMode = target.kind === 'v3' ? 'append' : 'fresh'

  log(`目标 storage：${storage_path}（${mode === 'append' ? '追加到已有 v3' : '新建 v3'}）`)

  const scanned: ScannedArchive[] = []
  for (let index = 0; index < archive_paths.length; index += 1) {
    const archive_path = archive_paths[index]!
    log(`扫描归档 (${index + 1}/${archive_paths.length})：${archive_path}`)
    const scan = await scan_archive(archive_path)
    const validated = validate_repo_archive_structure(scan.structure, {
      archive_file_paths: new Set(scan.archive_file_sizes.keys()),
    })
    scanned.push({ ...scan, archive_path, validated })
  }
  assert_unique_archive_item_ids(scanned)
  const merged_tags = merge_archive_tags(scanned)

  assert_no_blob_location_conflicts(options.blob_storage)

  const storage_parent = path.dirname(storage_path)
  if (storage_parent === storage_path) {
    throw new RepoArchiveError('invalid_target', `不能把文件系统根目录作为目标 storage: ${storage_path}`)
  }
  await fs.mkdir(storage_parent, { recursive: true })
  const staging_path = await fs.mkdtemp(
    path.join(storage_parent, `.${path.basename(storage_path)}.import-`),
  )

  const staging_blob_store = new BlobStore(
    rebase_blob_storage_for_staging(options.blob_storage, storage_path, staging_path),
    lock,
  )

  let db: V3Database | null = null
  let moved = false

  try {
    if (mode === 'append') {
      log('复制现有 v3 storage 到 staging…')
      db = await clone_v3_storage_for_append(storage_path, staging_path)
    } else {
      db = create_v3_storage(staging_path)
    }
    lock.lockRoot(staging_path, 'storage')
    lock.lockBlobRoots(staging_blob_store.config)

    const existing = load_existing_db_state(db)
    check_import_identities(db, scanned, merged_tags, existing)
    const resolved = resolve_import_ids(merged_tags, existing, scanned)

    const staging_blobs = new BlobService(
      db,
      staging_blob_store,
      options.blob_pack ?? EMPTY_BLOB_PACK_CONFIG,
      new BlobHealth(db, staging_path),
    )
    const new_blobs_by_id = new Map<string, BlobMeta>()
    const ingest_results: IngestResult[] = []
    for (let index = 0; index < scanned.length; index += 1) {
      const archive = scanned[index]!
      ingest_results.push(await ingest_archive_files(
        archive,
        staging_blobs,
        existing.blobs_by_id,
        new_blobs_by_id,
        log,
        `[${index + 1}/${scanned.length}]`,
        import_time,
      ))
    }

    const plans = scanned.map((archive, index) => build_archive_insert_plan(
      archive.validated,
      ingest_results[index]!.archive_path_to_blob,
      resolved.tag_ids,
      resolved.item_ids,
    ))
    const new_blobs = [...new_blobs_by_id.values()].sort((left, right) => left.id.localeCompare(right.id))
    function tag_attributes(tag: ResolvedTag) {
      const resolve_file = archive_file_resolver(ingest_results[tag.archive_index]!.archive_path_to_blob)
      const { attributes } = rewrite_book_texture_attributes(tag.attributes, tag.name, resolve_file)
      return { ...rewrite_tag_ids_in_attributes(attributes as Attributes, resolved.tag_ids), reference_count: 0 }
    }
    const new_tag_items: ItemInsertRow[] = resolved.new_tags.map(tag => ({
      id: tag.id,
      global_id: tag.global_id,
      alias: tag.alias,
      role: 'tag',
      kind: null,
      title: tag.name,
      name_key: tag.name_key,
      attributes_json: JSON.stringify(tag_attributes(tag)),
      parent_id: null,
      order_index: null,
      blob_id: null,
      release_date: null,
      create_date: import_time,
      update_date: import_time,
    }))

    let item_count = 0
    let item_tag_count = 0
    let archive_file_count = 0
    let cover_reference_count = 0
    let book_texture_item_count = 0
    let book_texture_file_ref_count = 0
    const items_by_role: ArchiveRoleCounts = { entity: 0, image: 0, file: 0 }
    const union_blobs = new Map<string, BlobMeta>()
    for (let index = 0; index < scanned.length; index += 1) {
      const archive = scanned[index]!
      const plan = plans[index]!
      const report = build_archive_report(archive, plan, ingest_results[index]!)
      item_count += report.item_count
      item_tag_count += report.item_tag_count
      archive_file_count += report.archive_file_count
      cover_reference_count += report.cover_reference_count
      book_texture_item_count += report.book_texture_item_count
      book_texture_file_ref_count += report.book_texture_file_ref_count
      add_role_counts(items_by_role, report.items_by_role)
      for (const [blob_id, blob] of ingest_results[index]!.archive_blobs) {
        union_blobs.set(blob_id, blob)
      }
    }

    let blob_bytes = 0
    for (const blob of union_blobs.values()) {
      blob_bytes += blob.size
    }
    let new_blob_bytes = 0
    for (const blob of new_blobs) {
      new_blob_bytes += blob.size
    }

    const expected_counts: RepoStorageCounts = {
      items: existing.counts.items + item_count,
      tags: existing.counts.tags + new_tag_items.length,
      item_tags: existing.counts.item_tags + item_tag_count,
      blobs: existing.counts.blobs + new_blobs.length,
      item_thumbnails: existing.counts.item_thumbnails,
    }

    log('写入 SQLite 并校验…')
    insert_batch_into_database(db, new_blobs, new_tag_items, plans, import_time)
    verify_database(db, expected_counts)
    const storage_counts = read_storage_counts(db)

    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    } catch {
      // WAL checkpoint is best-effort; the DB (plus any remaining WAL files)
      // is still a valid v3 storage and is moved as a whole.
    }
    db.close()
    db = null

    let commit_warnings: string[]
    if (mode === 'append') {
      commit_warnings = await commit_append_staging(staging_path, storage_path)
    } else {
      commit_warnings = await commit_fresh_staging(staging_path, storage_path)
    }
    moved = true

    const archive_reports = scanned.map((archive, index) => build_archive_report(
      archive,
      plans[index]!,
      ingest_results[index]!,
    ))
    const warnings: string[] = []
    for (const archive_report of archive_reports) {
      for (const warning of archive_report.warnings) {
        warnings.push(
          archive_reports.length === 1
            ? warning
            : `${path.basename(archive_report.archive_path)}: ${warning}`,
        )
      }
    }
    warnings.push(...commit_warnings)
    const unreferenced_files = [...new Set(
      archive_reports.flatMap(report => report.unreferenced_files),
    )].sort()

    return {
      storage_path,
      archive_paths,
      archive_count: archive_reports.length,
      mode,
      item_count,
      items_by_role,
      tag_count: merged_tags.length,
      new_tag_count: new_tag_items.length,
      item_tag_count,
      archive_file_count,
      blob_count: union_blobs.size,
      new_blob_count: new_blobs.length,
      blob_bytes,
      new_blob_bytes,
      deduped_file_count: archive_file_count - union_blobs.size,
      cover_reference_count,
      book_texture_item_count,
      book_texture_file_ref_count,
      unreferenced_files,
      archives: archive_reports,
      storage_counts,
      warnings,
      duration_ms: Date.now() - started_at,
    }
  } finally {
    if (db !== null) {
      try {
        db.close()
      } catch {
        // best-effort cleanup
      }
    }
    if (!moved) {
      try {
        await fs.rm(staging_path, { recursive: true, force: true })
      } catch {
        // best-effort cleanup; the original error is more important.
      }
    }
  }
}

export async function import_repo_archive(
  options: ImportRepoArchiveOptions,
): Promise<RepoImportReport> {
  const batch = await import_repo_archives({
    archive_paths: [options.archive_path],
    storage_path: options.storage_path,
    now: options.now,
    log: options.log,
    blob_storage: options.blob_storage,
    blob_pack: options.blob_pack,
  })
  const archive = batch.archives[0]!
  return {
    ...archive,
    storage_path: batch.storage_path,
    mode: batch.mode,
    new_tag_count: batch.new_tag_count,
    new_blob_count: batch.new_blob_count,
    new_blob_bytes: batch.new_blob_bytes,
    storage_counts: batch.storage_counts,
    warnings: batch.warnings,
    duration_ms: batch.duration_ms,
  }
}
