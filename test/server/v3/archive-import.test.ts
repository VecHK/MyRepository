import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { create_tar, type TarEntry } from '../../../src/web/views/Library/shared/tar'
import {
  RepoArchiveError,
  import_repo_archive as import_repo_archive_raw,
  import_repo_archives as import_repo_archives_raw,
  parse_repo_archive_structure,
  rewrite_book_texture_value,
  validate_repo_archive_structure,
  type RepoArchiveItemV2,
  type RepoArchiveStructureV2,
  type RepoArchiveTagV2,
} from '../../../src/server/archive'
import { check_v3_database, open_v3_database } from '../../../src/server/db'
import { test_blob_path, test_blob_storage, write_test_runtime_config } from './blob-storage-fixture'
import { create_test_image_service } from './image-service-fixture'
import { open_v3_repository } from '../../../src/server/repo/repository'
import { create_v3_storage } from '../../../src/server/storage'
import {
  parse_import_repo_cli_args,
  run_import_repo_cli,
} from '../../../src/server/commands/import-repo'

const CREATED = '2025-01-02T03:04:05.000Z'
const UPDATED = '2025-02-03T04:05:06.000Z'
const RELEASED = '2020-01-02T00:00:00.000Z'
const EXPORTED = '2026-12-21T00:00:00.000Z'
const NOW = 1_800_000_000_000

type ImportOneOptions = Parameters<typeof import_repo_archive_raw>[0]
type ImportManyOptions = Parameters<typeof import_repo_archives_raw>[0]
function import_repo_archive(options: Omit<ImportOneOptions, 'blob_storage'>) {
  return import_repo_archive_raw({ ...options, blob_storage: test_blob_storage(options.storage_path) })
}
function import_repo_archives(options: Omit<ImportManyOptions, 'blob_storage'>) {
  return import_repo_archives_raw({ ...options, blob_storage: test_blob_storage(options.storage_path) })
}

let tmp_dir: string

beforeEach(async () => {
  tmp_dir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-v3-archive-'))
})

afterEach(async () => {
  await fs.rm(tmp_dir, { recursive: true, force: true })
})

function sha256_hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex')
}

async function make_png(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 10, g: 20, b: 30 },
    },
  }).png().toBuffer()
}

function make_tag(
  source_id: number,
  name: string,
  attributes: Record<string, unknown> = {},
): RepoArchiveTagV2 {
  return { source_id, name, attributes } as RepoArchiveTagV2
}

type ItemOverrides = Partial<RepoArchiveItemV2>

function entity_item(
  key: string,
  source_id: number,
  overrides: ItemOverrides = {},
): RepoArchiveItemV2 {
  return {
    key,
    source_id,
    role: 'entity',
    kind: 'manga',
    title: key,
    attributes: {},
    tags: [],
    children: [],
    file: null,
    cover: null,
    cover_width: 0,
    cover_height: 0,
    release_date: null,
    create_date: CREATED,
    update_date: UPDATED,
    ...overrides,
  } as RepoArchiveItemV2
}

function file_item(
  key: string,
  source_id: number,
  file_id: string,
  role: 'image' | 'file' = 'image',
  overrides: ItemOverrides = {},
): RepoArchiveItemV2 {
  return entity_item(key, source_id, {
    role,
    kind: null,
    file: `file_pool/${file_id}`,
    ...overrides,
  })
}

function make_structure(parts: {
  root: string
  items: RepoArchiveItemV2[]
  tags: RepoArchiveTagV2[]
}): RepoArchiveStructureV2 {
  return {
    format: 'myrepository-repo',
    version: 2,
    exported_at: EXPORTED,
    root: parts.root,
    items: parts.items,
    tags: parts.tags,
  } as RepoArchiveStructureV2
}

function structure_entries(
  structure: RepoArchiveStructureV2,
  files: Record<string, Uint8Array | string>,
): TarEntry[] {
  const entries: TarEntry[] = [
    {
      name: 'structure.json',
      data: new Blob([JSON.stringify(structure, null, 2)], { type: 'application/json' }),
      birth_time: 1,
      mtime: 1,
    },
    {
      name: 'file_pool/',
      data: new Blob(),
      birth_time: 1,
      mtime: 1,
      kind: 'directory',
    },
  ]
  for (const [file_id, content] of Object.entries(files)) {
    const bytes = typeof content === 'string' ? Buffer.from(content) : Buffer.from(content)
    entries.push({
      name: `file_pool/${file_id}`,
      data: new Blob([bytes]),
      birth_time: 1,
      mtime: 1,
    })
  }
  return entries
}

async function write_archive(
  name: string,
  entries: TarEntry[],
): Promise<string> {
  const archive_path = path.join(tmp_dir, name)
  const blob = create_tar(entries)
  await fs.writeFile(archive_path, Buffer.from(await blob.arrayBuffer()))
  return archive_path
}

function listing_attribute(tag_id: number, tag_label: string): string {
  return JSON.stringify({
    desc: true,
    sort_by: 'id',
    value_table: {
      1: {
        input: [{ value: tag_id, label: tag_label, color: '#fff', isDisabled: false }],
        logic: 'and',
        invert: false,
      },
    },
    client_filter_rules: [{
      id: 1,
      type: 'has_tag',
      init_value: {
        input: [{ value: tag_id, label: tag_label, color: '#fff', isDisabled: false }],
        logic: 'and',
        invert: false,
        meaning: 'all_selected',
      },
    }],
  })
}

function steps_attribute(tag_id: number, tag_name: string): string {
  return JSON.stringify([{
    id: 1,
    kind: 'append',
    tag: { id: tag_id, name: tag_name, attributes: {} },
  }])
}

type FullFixture = {
  structure: RepoArchiveStructureV2
  files: Record<string, Buffer>
  hashes: {
    page: string
    cover: string
    bt_source: string
    bt_front: string
    bt_thumb: string
    note: string
    orphan: string
  }
  listing: string
  steps: string
}

async function make_full_fixture(): Promise<FullFixture> {
  const page = await make_png(3, 2)
  const cover = await make_png(2, 2)
  const bt_source = await make_png(4, 3)
  const bt_front = await make_png(5, 2)
  const bt_thumb = await make_png(1, 1)
  const note = Buffer.from('%PDF-1.4\nhello\n')
  const orphan = Buffer.from([1, 2, 3, 4, 5])

  const listing = listing_attribute(44, 'content/meme')
  const steps = steps_attribute(44, 'content/meme')
  const book_texture = {
    version: 2,
    mode: 'no-spine',
    sources: [{
      file_id: 'bt-source.png',
      width: 4,
      height: 3,
      crop: { x: 0, y: 0, width: 1, height: 1 },
    }],
    assets: {
      kind: 'single',
      faces: { front: { file_id: 'bt-front.png', width: 5, height: 2 } },
      thumbs: { front: { file_id: 'bt-thumb.png', width: 1, height: 1 } },
    },
  }

  const tags = [
    make_tag(10, 'type/manga', { tag_color: 'red', quick_tag_order: 0 }),
    make_tag(11, 'content/a'),
    make_tag(44, 'content/meme', { quick_tag_order: 1 }),
  ]
  const items: RepoArchiveItemV2[] = [
    file_item('item-4', 103, '13.jpg', 'image', {
      title: 'Page B',
      tags: ['content/a'],
      attributes: { orientation: -1, width: 3, height: 2 },
    }),
    entity_item('item-1', 100, {
      title: 'Root',
      tags: ['type/manga'],
      children: ['item-2', 'item-3'],
      attributes: { listing, steps, book_texture, root_flag: true },
    }),
    entity_item('item-3', 102, {
      title: 'Group',
      tags: ['type/manga'],
      children: ['item-4', 'item-5'],
    }),
    file_item('item-5', 104, 'note.pdf', 'file', {
      title: 'Note',
      attributes: { page_count: 1 },
    }),
    file_item('item-2', 101, '12.jpg', 'image', {
      title: 'Page A',
      tags: ['content/a'],
      cover: 'file_pool/12.cover.png',
      cover_width: 2,
      cover_height: 2,
      attributes: { orientation: -1, width: 3, height: 2 },
      release_date: RELEASED,
    }),
  ]

  return {
    structure: make_structure({ root: 'item-1', items, tags }),
    files: {
      '12.jpg': page,
      '13.jpg': page,
      '12.cover.png': cover,
      'bt-source.png': bt_source,
      'bt-front.png': bt_front,
      'bt-thumb.png': bt_thumb,
      'note.pdf': note,
      'orphan.bin': orphan,
    },
    hashes: {
      page: sha256_hex(page),
      cover: sha256_hex(cover),
      bt_source: sha256_hex(bt_source),
      bt_front: sha256_hex(bt_front),
      bt_thumb: sha256_hex(bt_thumb),
      note: sha256_hex(note),
      orphan: sha256_hex(orphan),
    },
    listing,
    steps,
  }
}

async function write_full_fixture(fixture: FullFixture): Promise<string> {
  return write_archive(
    'fixture.repo.tar',
    structure_entries(fixture.structure, fixture.files),
  )
}

function read_rows<T>(db: ReturnType<typeof open_v3_database>, sql: string): T[] {
  return db.prepare(sql).all() as unknown as T[]
}

function base_graph_fixture(): {
  structure: RepoArchiveStructureV2
  file_paths: Set<string>
} {
  return {
    structure: make_structure({
      root: 'root',
      items: [
        entity_item('root', 1, { children: ['img'], tags: ['type/manga'] }),
        file_item('img', 2, 'a.jpg', 'image'),
      ],
      tags: [make_tag(1, 'type/manga')],
    }),
    file_paths: new Set(['file_pool/a.jpg']),
  }
}

function graph_error(
  structure: RepoArchiveStructureV2,
  file_paths: ReadonlySet<string> = new Set(['file_pool/a.jpg']),
): RepoArchiveError {
  try {
    validate_repo_archive_structure(structure, { archive_file_paths: file_paths })
  } catch (error) {
    if (error instanceof RepoArchiveError) {
      return error
    }
    throw error
  }
  throw new Error('expected validation to fail')
}

describe('import_repo_archive', () => {
  it('writes newly imported source blobs into a Pack when configured and keeps the import timestamp', async () => {
    const bytes = await make_png(3, 4)
    const hash = sha256_hex(bytes)
    const file_id = `$blob_${hash}`
    const structure = small_tree_structure({ root_id: 10, child_id: 11, file_id })
    const archive_path = await write_archive('packed.repo.tar', structure_entries(structure, { [file_id]: bytes }))
    const storage_path = path.join(tmp_dir, 'packed-import')
    const report = await import_repo_archive_raw({
      archive_path,
      storage_path,
      now: NOW,
      blob_storage: test_blob_storage(storage_path),
      blob_pack: { purposes: ['source'] },
    })
    expect(report.new_blob_count).toBe(1)
    const db = open_v3_database(path.join(storage_path, 'myrepository.db'))
    try {
      expect(db.prepare('SELECT count(*) AS n FROM blob_pack_entries').get()?.n).toBe(1)
      expect(db.prepare('SELECT create_date FROM blobs WHERE id=?').get(hash)).toEqual({ create_date: NOW })
    } finally { db.close() }
    const packs = await fs.readdir(path.join(storage_path, 'blobs', 'source', '.packs'))
    expect(packs).toHaveLength(1)
    expect(packs[0]).toMatch(/\.pack$/)
  })

  it('imports public Blob filenames, resolving shared original and custom attribute references', async () => {
    const bytes = await make_png(3, 4)
    const hash = sha256_hex(bytes)
    const file_id = `$blob_${hash}`
    const structure = small_tree_structure({ root_id: 10, child_id: 11, file_id })
    structure.items[0].attributes = { attachments: [file_id] }
    const archive_path = await write_archive('public.repo.tar', structure_entries(structure, { [file_id]: bytes }))
    const storage_path = path.join(tmp_dir, 'public')
    await import_repo_archive({ archive_path, storage_path })
    const db = open_v3_database(path.join(storage_path, 'myrepository.db'))
    try {
      expect(db.prepare('SELECT item_id,source FROM blob_uses WHERE blob_id=? ORDER BY item_id').all(hash)).toEqual([
        { item_id: 10, source: 'attributes' }, { item_id: 11, source: 'original' },
      ])
      expect(db.prepare('SELECT * FROM blob_unreferenced').all()).toEqual([])
      const blob_totals = db.prepare(
        'SELECT count(*) AS count, COALESCE(sum(size), 0) AS bytes FROM blobs',
      ).get() as { count: number; bytes: number }
      expect(db.prepare(
        'SELECT registered_count, registered_bytes, file_count FROM blob_stats WHERE id = 1',
      ).get()).toEqual({
        registered_count: blob_totals.count,
        registered_bytes: blob_totals.bytes,
        file_count: 0,
      })
    } finally { db.close() }
  })

  it('imports a v2 archive into a new v3 storage with preserved ids, metadata and book_texture rewrite', async () => {
    const fixture = await make_full_fixture()
    const archive_path = await write_full_fixture(fixture)
    const storage_path = path.join(tmp_dir, 'v3-storage')

    const report = await import_repo_archive({
      archive_path,
      storage_path,
      now: NOW,
    })

    expect(report.item_count).toBe(5)
    expect(report.items_by_role).toEqual({ entity: 2, image: 2, file: 1 })
    expect(report.tag_count).toBe(3)
    expect(report.item_tag_count).toBe(4)
    expect(report.archive_file_count).toBe(8)
    expect(report.blob_count).toBe(7)
    expect(report.deduped_file_count).toBe(1)
    expect(report.cover_reference_count).toBe(1)
    expect(report.book_texture_item_count).toBe(1)
    expect(report.book_texture_file_ref_count).toBe(3)
    expect(report.unreferenced_files).toEqual(['file_pool/orphan.bin'])
    expect(report.root_key).toBe('item-1')
    expect(report.root_item_id).toBe(100)
    expect(report.exported_at).toBe(EXPORTED)

    const version = JSON.parse(await fs.readFile(path.join(storage_path, 'version.json'), 'utf8'))
    expect(version).toBe(4)
    expect((await fs.readdir(tmp_dir)).filter(name => name.includes('.import-'))).toEqual([])

    const db = open_v3_database(path.join(storage_path, 'myrepository.db'))
    try {
      const check = check_v3_database(db)
      expect(check.foreign_key_violations).toEqual([])
      expect(check.integrity).toEqual(['ok'])

      const all_items = read_rows<Record<string, any>>(
        db,
        'SELECT id, role, kind, title, attributes, parent_id, order_index, blob_id, release_date, create_date, update_date FROM items ORDER BY id',
      )
      const items = all_items.filter(item => item.role !== 'tag')
      expect(items.map(item => item.id)).toEqual([100, 101, 102, 103, 104])
      expect(items.map(item => [item.parent_id, item.order_index])).toEqual([
        [null, null],
        [100, 0],
        [100, 1],
        [102, 0],
        [102, 1],
      ])
      expect(items.map(item => item.role)).toEqual(['entity', 'image', 'entity', 'image', 'file'])
      expect(items.map(item => item.kind)).toEqual(['manga', null, 'manga', null, null])

      const root_attrs = JSON.parse(items[0]!.attributes) as Record<string, unknown>
      expect(root_attrs.root_flag).toBe(true)
      expect(root_attrs.listing).toBe(fixture.listing)
      expect(JSON.parse(root_attrs.steps as string)).toEqual([{
        id: 1,
        kind: 'append',
        tag: { id: 44, title: 'content/meme', attributes: {} },
      }])

      const book_texture = root_attrs.book_texture as any
      expect(Object.keys(book_texture.sources[0])).toContain('file_id')
      expect(book_texture.sources[0].file_id).toBe(fixture.hashes.bt_source)
      expect(book_texture.assets.faces.front.file_id).toBe(fixture.hashes.bt_front)
      expect(book_texture.assets.thumbs.front.file_id).toBe(fixture.hashes.bt_thumb)
      expect(book_texture.sources[0].width).toBe(4)
      expect(book_texture.assets.faces.front.width).toBe(5)
      expect(JSON.stringify(root_attrs)).not.toContain('bt-source.png')
      expect(JSON.stringify(root_attrs)).not.toContain('blob_id')

      expect(items[1]!.blob_id).toBe(fixture.hashes.page)
      expect(items[3]!.blob_id).toBe(fixture.hashes.page)
      expect(items[4]!.blob_id).toBe(fixture.hashes.note)
      expect(items[0]!.blob_id).toBeNull()
      expect(JSON.parse(items[1]!.attributes)).toEqual({ orientation: -1, width: 3, height: 2 })
      expect(items[1]!.release_date).toBe(Date.parse(RELEASED))
      expect(items[1]!.create_date).toBe(Date.parse(CREATED))
      expect(items[1]!.update_date).toBe(Date.parse(UPDATED))

      const tags = read_rows<Record<string, any>>(
        db,
        `SELECT id, title, name_key, attributes FROM items WHERE role = 'tag' ORDER BY id`,
      )
      expect(tags.map(tag => [tag.id, tag.title, tag.name_key])).toEqual([
        [10, 'type/manga', 'type/manga'],
        [11, 'content/a', 'content/a'],
        [44, 'content/meme', 'content/meme'],
      ])
      expect(tags.map(tag => JSON.parse(tag.attributes).reference_count)).toEqual([2, 2, 0])
      expect(JSON.parse(tags[0]!.attributes)).toMatchObject({ tag_color: 'red', quick_tag_order: 0, reference_count: 2 })

      const item_tags = read_rows<Record<string, any>>(
        db,
        'SELECT item_id, tag_id, position FROM item_tags ORDER BY item_id, position',
      )
      expect(item_tags.map(row => [row.item_id, row.tag_id, row.position])).toEqual([
        [100, 10, 0],
        [101, 11, 0],
        [102, 10, 0],
        [103, 11, 0],
      ])

      const blobs = read_rows<Record<string, any>>(
        db,
        'SELECT id, size, mime, width, height, create_date FROM blobs ORDER BY id',
      )
      expect(blobs).toHaveLength(7)
      const blob_by_id = new Map(blobs.map(blob => [blob.id, blob]))
      expect(blob_by_id.get(fixture.hashes.page)).toMatchObject({
        size: fixture.files['12.jpg']!.length,
        mime: 'image/png',
        width: 3,
        height: 2,
        create_date: NOW,
      })
      expect(blob_by_id.get(fixture.hashes.note)).toMatchObject({
        mime: 'application/pdf',
        width: null,
        height: null,
        create_date: NOW,
      })
      expect(blob_by_id.get(fixture.hashes.orphan)?.mime).toBe('application/octet-stream')
      for (const hash of Object.values(fixture.hashes)) {
        expect(blob_by_id.has(hash)).toBe(true)
        await expect(fs.stat(test_blob_path(storage_path, hash))).resolves.toBeDefined()
      }
      await expect(fs.readFile(test_blob_path(storage_path, fixture.hashes.page)))
        .resolves.toEqual(fixture.files['12.jpg'])
    } finally {
      db.close()
    }
  })
})

function clone_structure(): RepoArchiveStructureV2 {
  return structuredClone(base_graph_fixture().structure)
}

function book_texture_v2(source_file_id: string): Record<string, unknown> {
  return {
    version: 2,
    mode: 'no-spine',
    sources: [{
      file_id: source_file_id,
      width: 4,
      height: 3,
      crop: { x: 0, y: 0, width: 1, height: 1 },
    }],
    assets: {
      kind: 'single',
      faces: { front: { file_id: 'a.jpg', width: 1, height: 1 } },
      thumbs: { front: { file_id: 'a.jpg', width: 1, height: 1 } },
    },
  }
}

describe('archive v2 schema', () => {
  it('parses a valid document', () => {
    const { structure } = base_graph_fixture()
    const parsed = parse_repo_archive_structure(structure)
    expect(parsed.format).toBe('myrepository-repo')
    expect(parsed.version).toBe(2)
    expect(parsed.items).toHaveLength(2)
  })

  it('rejects v1 and other unknown versions with an explicit message', () => {
    const structure = base_graph_fixture().structure
    expect(() => parse_repo_archive_structure({ ...structure, version: 1 }))
      .toThrow(/不支持的归档版本 v1/)
    expect(() => parse_repo_archive_structure({ ...structure, version: 99 }))
      .toThrow(/不支持的归档版本 99/)
    expect(() => parse_repo_archive_structure({ ...structure, format: 'other' }))
      .toThrow(/format/)
    expect(() => parse_repo_archive_structure([])).toThrow(/顶层/)
  })

  it('rejects unknown fields at every level', () => {
    const with_top_extra = { ...clone_structure(), unexpected: true }
    expect(() => parse_repo_archive_structure(with_top_extra)).toThrow(RepoArchiveError)

    const with_item_extra = clone_structure()
    ;(with_item_extra.items[0] as unknown as Record<string, unknown>).unexpected = true
    expect(() => parse_repo_archive_structure(with_item_extra)).toThrow(RepoArchiveError)

    const with_tag_extra = clone_structure()
    ;(with_tag_extra.tags[0] as unknown as Record<string, unknown>).unexpected = true
    expect(() => parse_repo_archive_structure(with_tag_extra)).toThrow(RepoArchiveError)
  })

  it('rejects malformed field values', () => {
    const cases: Array<[string, (structure: any) => void]> = [
      ['bad role', s => { s.items[0].role = 'manga' }],
      ['bad kind', s => { s.items[0].kind = 'Manga' }],
      ['kind too long', s => { s.items[0].kind = 'a'.repeat(65) }],
      ['bad date', s => { s.items[0].create_date = '2026-02-30T00:00:00.000Z' }],
      ['non-utc date without offset', s => { s.items[0].create_date = '2026-01-01' }],
      ['unsafe file path', s => { s.items[1].file = 'file_pool/../a.jpg' }],
      ['absolute file path', s => { s.items[1].file = '/etc/passwd' }],
      ['missing file_pool prefix', s => { s.items[1].file = 'a.jpg' }],
      ['attributes array', s => { s.items[0].attributes = [] }],
      ['negative cover width', s => { s.items[1].cover_width = -1 }],
      ['zero source_id', s => { s.items[0].source_id = 0 }],
      ['float source_id', s => { s.items[0].source_id = 1.5 }],
      ['non-string child', s => { s.items[0].children = [1] }],
    ]
    for (const [label, mutate] of cases) {
      const structure = clone_structure()
      mutate(structure)
      expect(() => parse_repo_archive_structure(structure), label).toThrow(RepoArchiveError)
    }
  })
})

describe('validate_repo_archive_structure', () => {
  it('returns DFS pre-order, parent links, tag ids and root id', () => {
    const structure = make_structure({
      root: 'item-1',
      items: [
        entity_item('item-3', 3, { children: ['item-4'], tags: ['content/a'] }),
        entity_item('item-1', 1, { children: ['item-2', 'item-3'], tags: ['type/manga'] }),
        file_item('item-4', 4, 'b.jpg', 'image'),
        file_item('item-2', 2, 'a.jpg', 'image', { tags: ['content/a'] }),
      ],
      tags: [make_tag(8, 'content/a'), make_tag(7, 'type/manga')],
    })
    const validated = validate_repo_archive_structure(structure, {
      archive_file_paths: new Set(['file_pool/a.jpg', 'file_pool/b.jpg']),
    })
    expect(validated.items.map(item => [
      item.key, item.id, item.parent_id, item.order_index,
    ])).toEqual([
      ['item-1', 1, null, null],
      ['item-2', 2, 1, 0],
      ['item-3', 3, 1, 1],
      ['item-4', 4, 3, 0],
    ])
    expect(validated.root_id).toBe(1)
    expect(validated.items[2]!.tag_ids).toEqual([8])
    expect(validated.tags.map(tag => [tag.source_id, tag.name_key])).toEqual([
      [7, 'type/manga'],
      [8, 'content/a'],
    ])
    expect(validated.unreferenced_file_paths).toEqual([])
  })

  it('reports unreferenced file_pool entries without failing', () => {
    const { structure } = base_graph_fixture()
    const validated = validate_repo_archive_structure(structure, {
      archive_file_paths: new Set(['file_pool/a.jpg', 'file_pool/orphan.bin']),
    })
    expect(validated.unreferenced_file_paths).toEqual(['file_pool/orphan.bin'])
  })

  it('rejects duplicate keys and duplicate item source ids', () => {
    const duplicate_key = clone_structure()
    duplicate_key.items.push(entity_item('img', 3))
    expect(graph_error(duplicate_key).message).toMatch(/key 重复/)

    const duplicate_id = clone_structure()
    duplicate_id.items[1]!.source_id = 1
    expect(graph_error(duplicate_id).message).toMatch(/source_id 重复/)
  })

  it('rejects missing root, missing children, duplicate children and self children', () => {
    const missing_root = clone_structure()
    missing_root.root = 'missing'
    expect(graph_error(missing_root).message).toMatch(/root 指向不存在的/)

    const missing_child = clone_structure()
    missing_child.items[0]!.children = ['img', 'ghost']
    expect(graph_error(missing_child).message).toMatch(/不存在的 key/)

    const duplicate_child = clone_structure()
    duplicate_child.items[0]!.children = ['img', 'img']
    expect(graph_error(duplicate_child).message).toMatch(/children 重复/)

    const self_child = clone_structure()
    self_child.items[0]!.children = ['root']
    expect(graph_error(self_child).message).toMatch(/自身|环/)
  })

  it('rejects shared children and cycles', () => {
    const shared = clone_structure()
    shared.items[0]!.children = ['img', 'group']
    shared.items.push(entity_item('group', 3, { children: ['img'] }))
    expect(graph_error(shared).message).toMatch(/共享子项/)

    const cycle = clone_structure()
    cycle.items[0]!.children = ['group']
    cycle.items.push(entity_item('group', 3, { children: ['group'] }))
    expect(graph_error(cycle).message).toMatch(/环|自身/)
  })

  it('rejects multiple top-level items', () => {
    const extra_root = clone_structure()
    extra_root.items.push(entity_item('another-root', 3))
    expect(graph_error(extra_root).message).toMatch(/没有任何父项/)
  })

  it('rejects role/kind/file inconsistencies', () => {
    const entity_without_kind = clone_structure()
    entity_without_kind.items[0]!.kind = null
    expect(graph_error(entity_without_kind).message).toMatch(/必须提供 kind/)

    const entity_with_file = clone_structure()
    entity_with_file.items[0]!.file = 'file_pool/a.jpg'
    expect(graph_error(entity_with_file).message).toMatch(/file 必须为 null/)

    const image_with_kind = clone_structure()
    image_with_kind.items[1]!.kind = 'manga'
    expect(graph_error(image_with_kind).message).toMatch(/kind 必须为 null/)

    const image_without_file = clone_structure()
    image_without_file.items[1]!.file = null
    expect(graph_error(image_without_file).message).toMatch(/必须提供 file/)

    const image_with_children = clone_structure()
    image_with_children.items[1]!.children = ['root']
    expect(graph_error(image_with_children).message).toMatch(/不能有 children/)
  })

  it('rejects unresolved, duplicate and case-colliding tags', () => {
    const missing_tag = clone_structure()
    missing_tag.items[0]!.tags = ['missing']
    expect(graph_error(missing_tag).message).toMatch(/不存在的名称/)

    const duplicate_tag_id = clone_structure()
    duplicate_tag_id.tags.push(make_tag(1, 'type/other'))
    expect(graph_error(duplicate_tag_id).message).toMatch(/Tag source_id 重复/)

    const case_collision = clone_structure()
    case_collision.tags.push(make_tag(2, 'Type/MANGA'))
    expect(graph_error(case_collision).message).toMatch(/大小写不敏感重复/)

    const duplicate_item_tag = clone_structure()
    duplicate_item_tag.items[0]!.tags = ['type/manga', 'type/manga']
    expect(graph_error(duplicate_item_tag).message).toMatch(/重复引用同一个 Tag/)
  })

  it('rejects missing file/cover/book_texture references', () => {
    const missing_file = clone_structure()
    missing_file.items[1]!.file = 'file_pool/missing.jpg'
    expect(graph_error(missing_file).message).toMatch(/不存在的文件/)

    const missing_cover = clone_structure()
    missing_cover.items[0]!.cover = 'file_pool/missing-cover.jpg'
    expect(graph_error(missing_cover).message).toMatch(/不存在的文件/)

    const missing_book_texture = clone_structure()
    missing_book_texture.items[0]!.attributes = {
      book_texture: book_texture_v2('missing-bt.png'),
    }
    expect(graph_error(missing_book_texture).message).toMatch(
      /book_texture 引用了归档中不存在的文件/,
    )

    const invalid_book_texture = clone_structure()
    invalid_book_texture.items[0]!.attributes = {
      book_texture: { version: 2, mode: 'weird' },
    }
    expect(graph_error(invalid_book_texture).message).toMatch(/book_texture 非法/)

    const unsafe_book_texture_id = clone_structure()
    unsafe_book_texture_id.items[0]!.attributes = {
      book_texture: book_texture_v2('../evil.png'),
    }
    expect(graph_error(unsafe_book_texture_id).message).toMatch(/FileID 非法/)
  })
})

describe('import failure handling', () => {
  async function staging_leftovers(): Promise<string[]> {
    return (await fs.readdir(tmp_dir)).filter(name => name.includes('.import-'))
  }

  it('rejects v1 archives without creating the target', async () => {
    const fixture = await make_full_fixture()
    const v1_structure = {
      ...fixture.structure,
      version: 1,
    } as unknown as RepoArchiveStructureV2
    const archive_path = await write_archive(
      'v1.repo.tar',
      structure_entries(v1_structure, fixture.files),
    )
    const storage_path = path.join(tmp_dir, 'v1-target')

    await expect(import_repo_archive({ archive_path, storage_path }))
      .rejects.toMatchObject({ code: 'unsupported_version' })
    await expect(fs.stat(storage_path)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await staging_leftovers()).toEqual([])
  })

  it('rejects a non-empty target and leaves it untouched', async () => {
    const fixture = await make_full_fixture()
    const archive_path = await write_full_fixture(fixture)
    const storage_path = path.join(tmp_dir, 'occupied-target')
    await fs.mkdir(storage_path)
    await fs.writeFile(path.join(storage_path, 'sentinel.txt'), 'keep me')

    await expect(import_repo_archive({ archive_path, storage_path }))
      .rejects.toMatchObject({ code: 'target_not_empty' })
    expect(await fs.readFile(path.join(storage_path, 'sentinel.txt'), 'utf8')).toBe('keep me')
    expect(await staging_leftovers()).toEqual([])
  })

  it('rejects a target path that is a file', async () => {
    const archive_path = await write_full_fixture(await make_full_fixture())
    const storage_path = path.join(tmp_dir, 'target-is-file')
    await fs.writeFile(storage_path, 'not a dir')

    await expect(import_repo_archive({ archive_path, storage_path }))
      .rejects.toMatchObject({ code: 'invalid_target' })
    expect(await fs.readFile(storage_path, 'utf8')).toBe('not a dir')
    expect(await staging_leftovers()).toEqual([])
  })

  it('accepts an existing empty target directory', async () => {
    const fixture = await make_full_fixture()
    const archive_path = await write_full_fixture(fixture)
    const storage_path = path.join(tmp_dir, 'empty-target')
    await fs.mkdir(storage_path)

    const report = await import_repo_archive({ archive_path, storage_path, now: NOW })
    expect(report.item_count).toBe(5)
    expect(JSON.parse(await fs.readFile(path.join(storage_path, 'version.json'), 'utf8'))).toBe(4)
  })

  it('appends into an existing empty v3 storage (created by open_v3_storage)', async () => {
    const fixture = await make_full_fixture()
    const archive_path = await write_full_fixture(fixture)
    const storage_path = path.join(tmp_dir, 'empty-v3-target')
    const existing = create_v3_storage(storage_path)
    existing.close()

    const report = await import_repo_archive({ archive_path, storage_path, now: NOW })
    expect(report.mode).toBe('append')
    expect(report.item_count).toBe(5)
    expect(JSON.parse(await fs.readFile(path.join(storage_path, 'version.json'), 'utf8'))).toBe(4)

    const db = open_v3_database(path.join(storage_path, 'myrepository.db'))
    try {
      const row = db.prepare("SELECT count(*) AS count FROM items WHERE role <> 'tag'").get() as { count: number }
      expect(Number(row.count)).toBe(5)
      expect(check_v3_database(db).integrity).toEqual(['ok'])
    } finally {
      db.close()
    }
  })

  it('appends to an existing non-empty v3 storage without disturbing existing rows', async () => {
    const fixture = await make_full_fixture()
    const archive_path = await write_full_fixture(fixture)
    const storage_path = path.join(tmp_dir, 'used-v3-target')
    const existing = create_v3_storage(storage_path)
    existing.prepare(`
      INSERT INTO items
        (id, role, kind, title, name_key, attributes, parent_id, order_index, blob_id, release_date, create_date, update_date)
      VALUES (1, 'tag', NULL, 'x', 'x', '{"reference_count":0}', NULL, NULL, NULL, NULL, 1, 1)
    `).run()
    existing.close()

    const report = await import_repo_archive({ archive_path, storage_path, now: NOW })
    expect(report.mode).toBe('append')
    expect(report.new_tag_count).toBe(3)
    expect(report.new_blob_count).toBe(7)
    expect(report.storage_counts).toEqual({
      items: 5,
      tags: 4,
      item_tags: 4,
      blobs: 7,
      item_thumbnails: 0,
    })
    expect(await staging_leftovers()).toEqual([])

    const db = open_v3_database(path.join(storage_path, 'myrepository.db'))
    try {
      const tag_ids = (db.prepare("SELECT id FROM items WHERE role = 'tag' ORDER BY id").all() as Array<{ id: number }>)
        .map(row => Number(row.id))
      expect(tag_ids).toEqual([1, 10, 11, 44])
      const count = db.prepare("SELECT count(*) AS count FROM items WHERE role <> 'tag'").get() as { count: number }
      expect(Number(count.count)).toBe(5)
      expect(check_v3_database(db).integrity).toEqual(['ok'])
    } finally {
      db.close()
    }
  })

  it('cleans up staging when an image file cannot be decoded', async () => {
    const fixture = await make_full_fixture()
    fixture.files['12.jpg'] = Buffer.from('definitely not an image')
    const archive_path = await write_archive(
      'bad-image.repo.tar',
      structure_entries(fixture.structure, fixture.files),
    )
    const storage_path = path.join(tmp_dir, 'bad-image-target')

    await expect(import_repo_archive({ archive_path, storage_path }))
      .rejects.toMatchObject({ code: 'invalid_file_reference' })
    await expect(fs.stat(storage_path)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await staging_leftovers()).toEqual([])
  })

  it('rejects archives without structure.json', async () => {
    const archive_path = await write_archive('no-structure.repo.tar', [
      { name: 'file_pool/', data: new Blob(), birth_time: 1, mtime: 1, kind: 'directory' },
      {
        name: 'file_pool/a.jpg',
        data: new Blob([new Uint8Array([1, 2, 3])]),
        birth_time: 1,
        mtime: 1,
      },
    ])
    const storage_path = path.join(tmp_dir, 'no-structure-target')

    await expect(import_repo_archive({ archive_path, storage_path }))
      .rejects.toMatchObject({ code: 'invalid_archive' })
    await expect(fs.stat(storage_path)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await staging_leftovers()).toEqual([])
  })
})

describe('book_texture FileID -> blob id rewrite', () => {
  it('keeps legacy v1 keys and JSON-string encoding, replacing only values', async () => {
    const page = await make_png(2, 2)
    const front = await make_png(3, 3)
    const legacy_book_texture = {
      version: 1,
      mode: 'no-spine',
      front_file_id: 'front.jpg',
      back_file_id: null,
      image_width: 10,
      image_height: 20,
    }
    const structure = make_structure({
      root: 'root',
      items: [
        entity_item('root', 500, {
          children: ['img'],
          attributes: { book_texture: JSON.stringify(legacy_book_texture) },
        }),
        file_item('img', 501, 'a.jpg', 'image'),
      ],
      tags: [],
    })
    const archive_path = await write_archive(
      'legacy-book-texture.repo.tar',
      structure_entries(structure, { 'a.jpg': page, 'front.jpg': front }),
    )
    const storage_path = path.join(tmp_dir, 'legacy-bt-target')

    const report = await import_repo_archive({ archive_path, storage_path, now: NOW })
    expect(report.book_texture_item_count).toBe(1)
    expect(report.book_texture_file_ref_count).toBe(1)

    const db = open_v3_database(path.join(storage_path, 'myrepository.db'))
    try {
      const row = db.prepare('SELECT attributes FROM items WHERE id = 500').get() as { attributes: string }
      const attributes = JSON.parse(row.attributes) as Record<string, unknown>
      expect(typeof attributes.book_texture).toBe('string')
      const book_texture = JSON.parse(attributes.book_texture as string) as Record<string, any>
      expect(book_texture.front_file_id).toBe(sha256_hex(front))
      expect(book_texture.back_file_id).toBeNull()
      expect(book_texture.image_width).toBe(10)
      expect(book_texture.image_height).toBe(20)
      expect(book_texture).not.toHaveProperty('front_blob_id')
      expect(book_texture).not.toHaveProperty('back_blob_id')
      expect(book_texture).not.toHaveProperty('blob_id')
    } finally {
      db.close()
    }
  })

  it('rewrites v2 nested *_file_id values while keeping the field names', async () => {
    const page = await make_png(2, 2)
    const source = await make_png(4, 3)
    const front = await make_png(5, 2)
    const thumb = await make_png(1, 1)
    const structure = make_structure({
      root: 'root',
      items: [
        entity_item('root', 600, {
          children: ['img'],
          attributes: {
            book_texture: {
              version: 2,
              mode: 'no-spine',
              sources: [{
                file_id: 'source.png',
                width: 4,
                height: 3,
                crop: { x: 0, y: 0, width: 1, height: 1 },
              }],
              assets: {
                kind: 'single',
                faces: { front: { file_id: 'front.png', width: 5, height: 2 } },
                thumbs: { front: { file_id: 'thumb.png', width: 1, height: 1 } },
              },
            },
          },
        }),
        file_item('img', 601, 'a.jpg', 'image'),
      ],
      tags: [],
    })
    const files = {
      'a.jpg': page,
      'source.png': source,
      'front.png': front,
      'thumb.png': thumb,
    }
    const archive_path = await write_archive(
      'v2-book-texture.repo.tar',
      structure_entries(structure, files),
    )
    const storage_path = path.join(tmp_dir, 'v2-bt-target')
    await import_repo_archive({ archive_path, storage_path, now: NOW })

    const db = open_v3_database(path.join(storage_path, 'myrepository.db'))
    try {
      const row = db.prepare('SELECT attributes FROM items WHERE id = 600').get() as { attributes: string }
      const book_texture = JSON.parse(row.attributes).book_texture as Record<string, any>
      expect(book_texture.sources[0].file_id).toBe(sha256_hex(source))
      expect(book_texture.assets.faces.front.file_id).toBe(sha256_hex(front))
      expect(book_texture.assets.thumbs.front.file_id).toBe(sha256_hex(thumb))
      expect(JSON.stringify(book_texture)).not.toMatch(/source\.png|front\.png|thumb\.png/)
      expect(JSON.stringify(book_texture)).not.toContain('blob_id')
    } finally {
      db.close()
    }
  })

  it('rewrites v1 complete composite_file_id / source_file_ids arrays in place', () => {
    const raw = {
      version: 1,
      mode: 'complete',
      composite_file_id: 'composite.jpg',
      source_file_ids: ['source-1.jpg', 'source-2.jpg'],
      center_x: 0.5,
      spine_width: 0.1,
      face_width: 0.4,
      image_width: 100,
      image_height: 200,
    }
    const blobs = new Map([
      ['composite.jpg', 'a'.repeat(64)],
      ['source-1.jpg', 'b'.repeat(64)],
      ['source-2.jpg', 'c'.repeat(64)],
    ])
    const rewritten = rewrite_book_texture_value(raw, 'root', id => blobs.get(id)) as any
    expect(rewritten).toEqual({
      version: 1,
      mode: 'complete',
      composite_file_id: 'a'.repeat(64),
      source_file_ids: ['b'.repeat(64), 'c'.repeat(64)],
      center_x: 0.5,
      spine_width: 0.1,
      face_width: 0.4,
      image_width: 100,
      image_height: 200,
    })
    expect(rewritten).not.toHaveProperty('composite_blob_id')
    expect(rewritten).not.toHaveProperty('source_blob_ids')
    // The input object is not mutated.
    expect(raw.composite_file_id).toBe('composite.jpg')
  })
})

describe('content-addressed file_pool names', () => {
  it('detects image metadata without relying on file extensions', async () => {
    const page = await make_png(3, 4)
    const asset = await make_png(2, 2)
    const page_hash = sha256_hex(page)
    const asset_hash = sha256_hex(asset)
    const book_texture = {
      version: 2,
      mode: 'no-spine',
      sources: [{
        file_id: asset_hash,
        width: 2,
        height: 2,
        crop: { x: 0, y: 0, width: 1, height: 1 },
      }],
      assets: {
        kind: 'single',
        faces: { front: { file_id: asset_hash, width: 2, height: 2 } },
        thumbs: { front: { file_id: asset_hash, width: 2, height: 2 } },
      },
    }
    const structure = make_structure({
      root: 'root',
      items: [
        entity_item('root', 700, {
          children: ['img'],
          attributes: { book_texture },
        }),
        file_item('img', 701, page_hash, 'image'),
      ],
      tags: [],
    })
    const archive_path = await write_archive(
      'content-addressed.repo.tar',
      structure_entries(structure, { [page_hash]: page, [asset_hash]: asset }),
    )
    const storage_path = path.join(tmp_dir, 'content-addressed-target')

    const report = await import_repo_archive({ archive_path, storage_path, now: NOW })
    expect(report.archive_file_count).toBe(2)
    expect(report.blob_count).toBe(2)
    expect(report.book_texture_file_ref_count).toBe(3)

    const db = open_v3_database(path.join(storage_path, 'myrepository.db'))
    try {
      const page_row = db.prepare('SELECT blob_id FROM items WHERE id = 701').get() as { blob_id: string }
      expect(page_row.blob_id).toBe(page_hash)
      const page_blob = db.prepare('SELECT mime, width, height FROM blobs WHERE id = ?').get(page_hash)
      expect(page_blob).toMatchObject({ mime: 'image/png', width: 3, height: 4 })
      const asset_blob = db.prepare('SELECT mime, width, height FROM blobs WHERE id = ?').get(asset_hash)
      expect(asset_blob).toMatchObject({ mime: 'image/png', width: 2, height: 2 })

      const row = db.prepare('SELECT attributes FROM items WHERE id = 700').get() as { attributes: string }
      const rewritten = JSON.parse(row.attributes).book_texture
      expect(rewritten.sources[0].file_id).toBe(asset_hash)
      expect(rewritten.assets.faces.front.file_id).toBe(asset_hash)
      expect(rewritten.assets.thumbs.front.file_id).toBe(asset_hash)
      expect(JSON.stringify(rewritten)).not.toContain('blob_id')
    } finally {
      db.close()
    }
  })
})

describe('import-repo CLI', () => {
  it('parses positional and flag forms', () => {
    expect(parse_import_repo_cli_args(['archive.repo.tar', 'target'])).toMatchObject({
      archive_paths: ['archive.repo.tar'],
      storage_path: 'target',
      json: false,
      help: false,
    })
    expect(parse_import_repo_cli_args(['--storage', 'target', '--json', 'archive.repo.tar']))
      .toMatchObject({
        archive_paths: ['archive.repo.tar'],
        storage_path: 'target',
        json: true,
      })
    expect(parse_import_repo_cli_args(['archive.repo.tar', '--storage=target']))
      .toMatchObject({ archive_paths: ['archive.repo.tar'], storage_path: 'target' })
    const multiple = parse_import_repo_cli_args([
      'a.repo.tar', 'b.repo.tar', 'c.repo.tar', '--storage', 'target',
    ])
    expect(multiple).toEqual({
      archive_paths: ['a.repo.tar', 'b.repo.tar', 'c.repo.tar'],
      storage_path: 'target',
      config_path: null,
      json: false,
      help: false,
    })
    expect(() => parse_import_repo_cli_args(['a.repo.tar', 'b.repo.tar']))
      .toThrow(/多个归档必须使用 --storage/)
    expect(() => parse_import_repo_cli_args(['a.repo.tar', 'b.repo.tar', 'c.repo.tar']))
      .toThrow(/多个归档必须使用 --storage/)
    expect(parse_import_repo_cli_args(['--help'])).toMatchObject({ help: true })
    expect(() => parse_import_repo_cli_args(['--nope'])).toThrow(/未知选项/)
    expect(() => parse_import_repo_cli_args(['archive.repo.tar', '--storage'])).toThrow(/缺少参数/)
  })

  it('prints usage for --help and returns 2 for bad arguments', async () => {
    const out: string[] = []
    const err: string[] = []
    const io = {
      stdout: (text: string) => { out.push(text) },
      stderr: (text: string) => { err.push(text) },
    }
    expect(await run_import_repo_cli(['--help'], io)).toBe(0)
    expect(out.join('')).toContain('用法:')

    expect(await run_import_repo_cli(['--unknown'], io)).toBe(2)
    expect(err.join('')).toContain('参数错误')
    expect(await run_import_repo_cli([], io)).toBe(2)
  })

  it('runs the import and emits a JSON report with --json', async () => {
    const fixture = await make_full_fixture()
    const archive_path = await write_full_fixture(fixture)
    const storage_path = path.join(tmp_dir, 'cli-target')
    const config_path = await write_test_runtime_config(tmp_dir, storage_path)
    const out: string[] = []
    const err: string[] = []

    const code = await run_import_repo_cli(
      [archive_path, storage_path, '--config', config_path, '--json'],
      { stdout: text => { out.push(text) }, stderr: text => { err.push(text) } },
    )
    expect(code).toBe(0)
    expect(err).toEqual([])
    const report = JSON.parse(out.join('')) as Record<string, any>
    expect(report.item_count).toBe(5)
    expect(report.storage_path).toBe(storage_path)
    expect(report.blob_count).toBe(7)
    expect(JSON.parse(await fs.readFile(path.join(storage_path, 'version.json'), 'utf8'))).toBe(4)
  })
})

function small_tree_structure(spec: {
  root_id: number
  child_id: number
  file_id: string
  tags?: RepoArchiveTagV2[]
  root_tag_names?: string[]
}): RepoArchiveStructureV2 {
  return make_structure({
    root: 'root',
    items: [
      entity_item('root', spec.root_id, {
        children: ['page'],
        tags: spec.root_tag_names ?? ['type/manga'],
      }),
      file_item('page', spec.child_id, spec.file_id, 'image'),
    ],
    tags: spec.tags ?? [
      make_tag(1, 'type/manga', { tag_color: 'red' }),
      make_tag(9, 'unused/tag'),
    ],
  })
}

async function write_small_tree_archive(
  name: string,
  spec: {
    root_id: number
    child_id: number
    file_id: string
    file_bytes: Buffer
    tags?: RepoArchiveTagV2[]
    root_tag_names?: string[]
  },
): Promise<string> {
  return write_archive(
    name,
    structure_entries(small_tree_structure(spec), { [spec.file_id]: spec.file_bytes }),
  )
}

async function no_import_leftovers(): Promise<string[]> {
  return (await fs.readdir(tmp_dir)).filter(
    name => name.includes('.import-') || name.includes('.pre-import-'),
  )
}

describe('multi-archive imports and append', () => {
  it('imports multiple archives into one fresh storage, merging identical all-tags and deduping blobs', async () => {
    const shared = await make_png(2, 2)
    const archive_a = await write_small_tree_archive('a.repo.tar', {
      root_id: 10, child_id: 11, file_id: 'a.png', file_bytes: shared,
    })
    const archive_b = await write_small_tree_archive('b.repo.tar', {
      root_id: 20, child_id: 21, file_id: 'b.png', file_bytes: shared,
    })
    const storage_path = path.join(tmp_dir, 'batch-target')

    const report = await import_repo_archives({
      archive_paths: [archive_a, archive_b],
      storage_path,
      now: NOW,
    })

    expect(report.archive_count).toBe(2)
    expect(report.mode).toBe('fresh')
    expect(report.item_count).toBe(4)
    expect(report.items_by_role).toEqual({ entity: 2, image: 2, file: 0 })
    expect(report.tag_count).toBe(2)
    expect(report.new_tag_count).toBe(2)
    expect(report.item_tag_count).toBe(2)
    expect(report.archive_file_count).toBe(2)
    expect(report.blob_count).toBe(1)
    expect(report.new_blob_count).toBe(1)
    expect(report.deduped_file_count).toBe(1)
    expect(report.storage_counts).toEqual({
      items: 4, tags: 2, item_tags: 2, blobs: 1, item_thumbnails: 0,
    })
    expect(report.archives.map(archive => archive.root_item_id)).toEqual([10, 20])
    expect(report.archives.map(archive => archive.blob_count)).toEqual([1, 1])

    const db = open_v3_database(path.join(storage_path, 'myrepository.db'))
    try {
      const items = db.prepare(
        "SELECT id, role, parent_id, order_index, blob_id FROM items WHERE role <> 'tag' ORDER BY id",
      ).all() as Array<Record<string, any>>
      expect(items.map(item => [
        Number(item.id), item.role, item.parent_id === null ? null : Number(item.parent_id),
        item.order_index === null ? null : Number(item.order_index),
      ])).toEqual([
        [10, 'entity', null, null],
        [11, 'image', 10, 0],
        [20, 'entity', null, null],
        [21, 'image', 20, 0],
      ])
      expect(items[1]!.blob_id).toBe(items[3]!.blob_id)
      expect(items[0]!.blob_id).toBeNull()
      expect(items[2]!.blob_id).toBeNull()

      const tags = db.prepare("SELECT id, title FROM items WHERE role = 'tag' ORDER BY id").all() as Array<Record<string, any>>
      expect(tags.map(tag => [Number(tag.id), tag.title])).toEqual([
        [1, 'type/manga'], [9, 'unused/tag'],
      ])
      const item_tags = db.prepare(
        'SELECT item_id, tag_id, position FROM item_tags ORDER BY item_id',
      ).all() as Array<Record<string, any>>
      expect(item_tags.map(row => [Number(row.item_id), Number(row.tag_id), Number(row.position)]))
        .toEqual([[10, 1, 0], [20, 1, 0]])
      expect(check_v3_database(db).integrity).toEqual(['ok'])
    } finally {
      db.close()
    }
  })

  it('appends further archives into an existing v3 storage, skipping identical tags and reusing blobs', async () => {
    const shared = await make_png(2, 2)
    const other = await make_png(3, 3)
    const archive_a = await write_small_tree_archive('append-a.repo.tar', {
      root_id: 10, child_id: 11, file_id: 'a.png', file_bytes: shared,
    })
    const archive_b = await write_small_tree_archive('append-b.repo.tar', {
      root_id: 20, child_id: 21, file_id: 'b.png', file_bytes: shared,
    })
    const archive_c = await write_small_tree_archive('append-c.repo.tar', {
      root_id: 30, child_id: 31, file_id: 'c.png', file_bytes: other,
    })
    const storage_path = path.join(tmp_dir, 'append-target')

    const first = await import_repo_archives({
      archive_paths: [archive_a],
      storage_path,
      now: NOW,
    })
    expect(first.mode).toBe('fresh')
    expect(first.storage_counts).toEqual({
      items: 2, tags: 2, item_tags: 1, blobs: 1, item_thumbnails: 0,
    })

    const second = await import_repo_archives({
      archive_paths: [archive_b, archive_c],
      storage_path,
      now: NOW,
    })
    expect(second.mode).toBe('append')
    expect(second.archive_count).toBe(2)
    expect(second.item_count).toBe(4)
    expect(second.items_by_role).toEqual({ entity: 2, image: 2, file: 0 })
    expect(second.tag_count).toBe(2)
    expect(second.new_tag_count).toBe(0)
    expect(second.item_tag_count).toBe(2)
    expect(second.blob_count).toBe(2)
    expect(second.new_blob_count).toBe(1)
    expect(second.storage_counts).toEqual({
      items: 6, tags: 2, item_tags: 3, blobs: 2, item_thumbnails: 0,
    })
    expect(await no_import_leftovers()).toEqual([])

    const db = open_v3_database(path.join(storage_path, 'myrepository.db'))
    try {
      const items = db.prepare(
        "SELECT id, role, parent_id, blob_id FROM items WHERE role <> 'tag' ORDER BY id",
      ).all() as Array<Record<string, any>>
      expect(items.map(item => Number(item.id))).toEqual([10, 11, 20, 21, 30, 31])
      expect(items.map(item => item.role)).toEqual([
        'entity', 'image', 'entity', 'image', 'entity', 'image',
      ])
      expect(items[1]!.blob_id).toBe(items[3]!.blob_id)
      expect(items[1]!.blob_id).not.toBe(items[5]!.blob_id)
      expect(items[0]!.parent_id).toBeNull()
      expect(items[2]!.parent_id).toBeNull()
      expect(items[4]!.parent_id).toBeNull()

      const tag_count = Number(
        (db.prepare("SELECT count(*) AS count FROM items WHERE role = 'tag'").get() as { count: number }).count,
      )
      expect(tag_count).toBe(2)
      const item_tag_count = Number(
        (db.prepare('SELECT count(*) AS count FROM item_tags').get() as { count: number }).count,
      )
      expect(item_tag_count).toBe(3)
      expect(check_v3_database(db).integrity).toEqual(['ok'])
    } finally {
      db.close()
    }
  })

  it('preserves GC root identities and unreferenced clocks when appending into the default internal blob root', async () => {
    const storage_path = path.join(tmp_dir, 'append-gc-state')
    const repo = await open_v3_repository(
      storage_path,
      test_blob_storage(storage_path),
      create_test_image_service(),
    )
    let unreferenced_id: string
    try {
      await fs.mkdir(repo.blob_store.write_root('source'), { recursive: true })
      const meta = await repo.upload_blob({
        bytes: await make_png(1, 1), filename: 'old.png', purpose: 'preview',
      })
      unreferenced_id = meta.id
      await repo.gc.run('scan')
      repo.db.prepare('UPDATE blob_unreferenced SET since = ? WHERE blob_id = ?')
        .run(123_456_789, unreferenced_id)
    } finally {
      await repo.gc.stop()
      repo.close()
    }

    const archive = await write_small_tree_archive('append-gc-state.repo.tar', {
      root_id: 60, child_id: 61, file_id: 'new.png', file_bytes: await make_png(2, 2),
    })
    const report = await import_repo_archives({
      archive_paths: [archive], storage_path, now: NOW,
    })
    expect(report.mode).toBe('append')

    const reopened = await open_v3_repository(
      storage_path,
      test_blob_storage(storage_path),
      create_test_image_service(),
    )
    try {
      await reopened.gc.run('scan')
      expect(reopened.db.prepare(
        'SELECT since FROM blob_unreferenced WHERE blob_id = ?',
      ).get(unreferenced_id)).toEqual({ since: 123_456_789 })
    } finally {
      await reopened.gc.stop()
      reopened.close()
    }
  })

  it('rejects duplicate item source ids and conflicting tags across archives before touching the target', async () => {
    const bytes = await make_png(2, 2)
    const archive_a = await write_small_tree_archive('conflict-a.repo.tar', {
      root_id: 10, child_id: 11, file_id: 'a.png', file_bytes: bytes,
    })
    const duplicate_root = await write_small_tree_archive('dup-root.repo.tar', {
      root_id: 10, child_id: 12, file_id: 'd.png', file_bytes: bytes,
    })
    const duplicate_target = path.join(tmp_dir, 'duplicate-target')
    await expect(import_repo_archives({
      archive_paths: [archive_a, duplicate_root],
      storage_path: duplicate_target,
    })).rejects.toThrow(/重复的 Item source_id/)
    await expect(fs.stat(duplicate_target)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await no_import_leftovers()).toEqual([])

    const conflicting_attributes = await write_small_tree_archive('tag-attrs.repo.tar', {
      root_id: 40,
      child_id: 41,
      file_id: 'e.png',
      file_bytes: bytes,
      tags: [
        make_tag(1, 'type/manga', { tag_color: 'blue' }),
        make_tag(9, 'unused/tag'),
      ],
    })
    const attrs_target = path.join(tmp_dir, 'tag-attrs-target')
    await expect(import_repo_archives({
      archive_paths: [archive_a, conflicting_attributes],
      storage_path: attrs_target,
    })).rejects.toThrow(/Tag 定义冲突|不一致/)
    await expect(fs.stat(attrs_target)).rejects.toMatchObject({ code: 'ENOENT' })

    const conflicting_name_key = await write_small_tree_archive('tag-key.repo.tar', {
      root_id: 50,
      child_id: 51,
      file_id: 'f.png',
      file_bytes: bytes,
      tags: [make_tag(2, 'type/manga'), make_tag(9, 'unused/tag')],
    })
    const key_target = path.join(tmp_dir, 'tag-key-target')
    await expect(import_repo_archives({
      archive_paths: [archive_a, conflicting_name_key],
      storage_path: key_target,
    })).rejects.toThrow(/name_key.*同时对应 source_id/)
    await expect(fs.stat(key_target)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await no_import_leftovers()).toEqual([])
  })

  it('leaves an existing v3 storage untouched when an append conflicts', async () => {
    const bytes = await make_png(2, 2)
    const archive_a = await write_small_tree_archive('atomic-a.repo.tar', {
      root_id: 10, child_id: 11, file_id: 'a.png', file_bytes: bytes,
    })
    const duplicate_root = await write_small_tree_archive('atomic-dup.repo.tar', {
      root_id: 10, child_id: 12, file_id: 'd.png', file_bytes: bytes,
    })
    const conflicting_tag = await write_small_tree_archive('atomic-tag.repo.tar', {
      root_id: 60,
      child_id: 61,
      file_id: 'g.png',
      file_bytes: bytes,
      tags: [
        make_tag(1, 'type/manga', { tag_color: 'blue' }),
        make_tag(9, 'unused/tag'),
      ],
    })
    const storage_path = path.join(tmp_dir, 'atomic-target')
    await import_repo_archives({ archive_paths: [archive_a], storage_path, now: NOW })

    const snapshot = () => {
      const db = open_v3_database(path.join(storage_path, 'myrepository.db'))
      try {
        return {
          items: (db.prepare('SELECT id, blob_id FROM items ORDER BY id').all() as Array<Record<string, any>>)
            .map(row => [Number(row.id), row.blob_id]),
          tags: (db.prepare("SELECT id, title, attributes FROM items WHERE role = 'tag' ORDER BY id").all() as Array<Record<string, any>>)
            .map(row => [Number(row.id), row.title, row.attributes]),
        }
      } finally {
        db.close()
      }
    }
    const before = snapshot()

    await expect(import_repo_archives({
      archive_paths: [duplicate_root],
      storage_path,
    })).rejects.toThrow(/已存在于目标 storage/)
    expect(snapshot()).toEqual(before)
    expect(await no_import_leftovers()).toEqual([])

    await expect(import_repo_archives({
      archive_paths: [conflicting_tag],
      storage_path,
    })).rejects.toThrow(/与目标 storage 现有 Tag 不一致/)
    expect(snapshot()).toEqual(before)
    expect(await no_import_leftovers()).toEqual([])
  })

  it('runs a multi-archive import through the CLI with --storage', async () => {
    const shared = await make_png(2, 2)
    const archive_a = await write_small_tree_archive('cli-multi-a.repo.tar', {
      root_id: 10, child_id: 11, file_id: 'a.png', file_bytes: shared,
    })
    const archive_b = await write_small_tree_archive('cli-multi-b.repo.tar', {
      root_id: 20, child_id: 21, file_id: 'b.png', file_bytes: shared,
    })
    const storage_path = path.join(tmp_dir, 'cli-multi-target')
    const config_path = await write_test_runtime_config(tmp_dir, storage_path)
    const out: string[] = []
    const err: string[] = []

    const code = await run_import_repo_cli(
      [archive_a, archive_b, '--storage', storage_path, '--config', config_path, '--json'],
      { stdout: text => { out.push(text) }, stderr: text => { err.push(text) } },
    )
    expect(code).toBe(0)
    expect(err).toEqual([])
    const report = JSON.parse(out.join('')) as Record<string, any>
    expect(report.archive_count).toBe(2)
    expect(report.item_count).toBe(4)
    expect(report.mode).toBe('fresh')
    expect(report.storage_counts).toEqual({
      items: 4, tags: 2, item_tags: 2, blobs: 1, item_thumbnails: 0,
    })

    // Human-readable multi-archive output.
    const human_out: string[] = []
    const human_err: string[] = []
    const human_storage_path = path.join(tmp_dir, 'cli-multi-human-target')
    const human_config_path = await write_test_runtime_config(tmp_dir, human_storage_path)
    const human_code = await run_import_repo_cli(
      [archive_a, archive_b, '--storage', human_storage_path, '--config', human_config_path],
      { stdout: text => { human_out.push(text) }, stderr: text => { human_err.push(text) } },
    )
    expect(human_code).toBe(0)
    expect(human_err).toEqual([])
    expect(human_out.join('')).toContain('批量导入完成')
    expect(human_out.join('')).toContain('storage 总计: items 4')
  })

  it('ignores reference_count when merging identical tags from multiple archives', async () => {
    const png = await make_png(2, 2)
    const tags = [make_tag(1, 'type/manga', { tag_color: 'red', reference_count: 5 })]
    const archive_a = await write_small_tree_archive('reference-count-a.repo.tar', {
      root_id: 10, child_id: 11, file_id: 'a.png', file_bytes: png, tags,
    })
    const archive_b = await write_small_tree_archive('reference-count-b.repo.tar', {
      root_id: 20, child_id: 21, file_id: 'b.png', file_bytes: png, tags,
    })
    const storage_path = path.join(tmp_dir, 'reference-count-target')

    const report = await import_repo_archives({
      archive_paths: [archive_a, archive_b],
      storage_path,
      now: NOW,
    })
    expect(report.tag_count).toBe(1)
    expect(report.new_tag_count).toBe(1)
    expect(report.item_tag_count).toBe(2)
    const db = open_v3_database(path.join(storage_path, 'myrepository.db'))
    try {
      const row = db.prepare(
        `SELECT attributes FROM items WHERE role = 'tag'`,
      ).get() as { attributes: string }
      expect(JSON.parse(row.attributes)).toEqual({ tag_color: 'red', reference_count: 2 })
    } finally {
      db.close()
    }
  })

  it('writes imported source blobs into an external configured blob root without creating storage/blobs', async () => {
    const png = await make_png(2, 2)
    const archive = await write_small_tree_archive('external-blob-root.repo.tar', {
      root_id: 700, child_id: 701, file_id: 'external.png', file_bytes: png,
    })
    const storage_path = path.join(tmp_dir, 'external-blob-root-storage')
    const blob_root = path.join(tmp_dir, 'external-blob-root')
    await fs.mkdir(blob_root)
    const blob_storage = { blob_storage_path: blob_root, blob_storage_locations: {} }

    const report = await import_repo_archive_raw({
      archive_path: archive,
      storage_path,
      now: NOW,
      blob_storage,
    })
    expect(report.blob_count).toBeGreaterThan(0)

    const db = open_v3_database(path.join(storage_path, 'myrepository.db'))
    try {
      const ids = (db.prepare('SELECT id FROM blobs ORDER BY id').all() as Array<{ id: string }>)
        .map(row => row.id)
      expect(ids.length).toBe(report.blob_count)
      for (const id of ids) {
        await expect(fs.stat(path.join(
          blob_root, 'source', id.slice(0, 2), id.slice(2, 4), id,
        ))).resolves.toBeDefined()
      }
    } finally {
      db.close()
    }
    await expect(fs.stat(path.join(storage_path, 'blobs'))).rejects.toThrow()
    expect(JSON.parse(await fs.readFile(path.join(storage_path, 'version.json'), 'utf8'))).toBe(4)
  })

  it('does not alias unresolved archive TagIDs when allocating fresh Tag Item ids', async () => {
    const png = await make_png(2, 2)
    const structure = make_structure({
      root: 'root',
      items: [
        entity_item('root', 1, {
          children: ['page'],
          tags: ['type/manga'],
          attributes: { listing: listing_attribute(3, 'ghost') },
        }),
        file_item('page', 2, 'a.png', 'image'),
      ],
      tags: [make_tag(1, 'type/manga'), make_tag(2, 'unused/tag')],
    })
    const archive = await write_archive(
      'alias-archive-tag-ids.repo.tar',
      structure_entries(structure, { 'a.png': png }),
    )
    const storage_path = path.join(tmp_dir, 'alias-archive-tag-ids-target')

    await import_repo_archive({ archive_path: archive, storage_path, now: NOW })
    const db = open_v3_database(path.join(storage_path, 'myrepository.db'))
    try {
      const tags = db.prepare(
        `SELECT id, title FROM items WHERE role = 'tag' ORDER BY id`,
      ).all() as Array<{ id: number; title: string }>
      expect(tags.map(tag => [Number(tag.id), tag.title])).toEqual([
        [4, 'type/manga'], [5, 'unused/tag'],
      ])
      expect(db.prepare('SELECT id FROM items WHERE id = 3').get()).toBeUndefined()
      const root_attrs = JSON.parse(
        (db.prepare('SELECT attributes FROM items WHERE id = 1').get() as { attributes: string }).attributes,
      ) as Record<string, any>
      const listing = JSON.parse(root_attrs.listing) as any
      expect(listing.value_table[1].input[0].value).toBe(3)
    } finally {
      db.close()
    }
  })

  it('allocates fresh Tag Item ids when archive Tag source_ids collide with item ids', async () => {
    const png = await make_png(2, 2)
    const archive = await write_small_tree_archive('colliding-tag-ids.repo.tar', {
      root_id: 1,
      child_id: 2,
      file_id: 'collide.png',
      file_bytes: png,
      tags: [make_tag(1, 'type/manga'), make_tag(2, 'unused/tag')],
    })
    const storage_path = path.join(tmp_dir, 'colliding-tag-ids-target')

    const report = await import_repo_archive({ archive_path: archive, storage_path, now: NOW })
    expect(report.item_count).toBe(2)
    expect(report.tag_count).toBe(2)
    expect(report.new_tag_count).toBe(2)

    const db = open_v3_database(path.join(storage_path, 'myrepository.db'))
    try {
      const tags = db.prepare(
        `SELECT id, title FROM items WHERE role = 'tag' ORDER BY id`,
      ).all() as Array<{ id: number; title: string }>
      expect(tags.map(tag => [Number(tag.id), tag.title])).toEqual([
        [3, 'type/manga'], [4, 'unused/tag'],
      ])
      const link = db.prepare(
        'SELECT tag_id FROM item_tags WHERE item_id = ? AND position = 0',
      ).get(1) as { tag_id: number }
      expect(Number(link.tag_id)).toBe(3)
    } finally {
      db.close()
    }
  })
})
