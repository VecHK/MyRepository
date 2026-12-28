import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import sharp from 'sharp'
import {
  build_legacy_v2_archive_structure,
  classify_legacy_v2_item,
  collect_legacy_v2_tree,
  export_legacy_v2_archives,
  legacy_file_pool_file_path,
  load_legacy_v2_storage,
  make_legacy_archive_filename,
  make_unique_legacy_archive_filename,
  plan_legacy_v2_export_trees,
  resolve_legacy_v2_root,
  sanitize_legacy_archive_filename_part,
  type LegacyV2Item,
} from '../../../src/server/archive/export-legacy-v2'
import { parse_repo_archive_structure } from '../../../src/server/archive/schema'
import { validate_repo_archive_structure } from '../../../src/server/archive/validate'
import {
  collect_entry_bytes,
  iterate_repo_archive_entries,
} from '../../../src/server/archive/tar-reader'
import {
  import_repo_archive as import_repo_archive_raw,
  import_repo_archives as import_repo_archives_raw,
} from '../../../src/server/archive/import-repo'
import { test_blob_storage, write_test_runtime_config } from './blob-storage-fixture'
import { check_v3_database, open_v3_database } from '../../../src/server/db'
import {
  parse_export_legacy_cli_args,
  run_export_legacy_cli,
} from '../../../src/server/commands/export-legacy-v2'
import { run_import_repo_cli } from '../../../src/server/commands/import-repo'

const CREATED = '2025-01-02T03:04:05.000Z'
const UPDATED = '2025-02-03T04:05:06.000Z'
const RELEASED = '2020-01-02T00:00:00.000Z'
const EXPORTED = '2026-12-21T01:02:03.000Z'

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
  tmp_dir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-v3-export-'))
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

function legacy_item(id: number, overrides: Record<string, unknown> = {}): any {
  return {
    id,
    title: `Item ${id}`,
    attributes: {},
    cover: null,
    cover_width: 0,
    cover_height: 0,
    original: null,
    parent: null,
    tags: [],
    release_date: null,
    create_date: CREATED,
    update_date: UPDATED,
    ...overrides,
  }
}

function listing_attribute(tag_id: number, tag_label: string): string {
  return JSON.stringify({
    desc: false,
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
  storage_path: string
  filepool_path: string
  items: any[]
  tags: any[]
  files: Record<string, Buffer>
  hashes: Record<string, string>
  listing: string
  steps: string
  book_texture: Record<string, unknown>
}

async function write_legacy_storage_files(
  storage_path: string,
  items: any[],
  tags: any[],
  files: Record<string, Uint8Array>,
): Promise<void> {
  const filepool_path = path.join(storage_path, 'files')
  await fs.mkdir(path.join(storage_path, 'item-pool'), { recursive: true })
  await fs.mkdir(path.join(storage_path, 'tag-pool'), { recursive: true })
  await fs.mkdir(filepool_path, { recursive: true })
  for (const tag of tags) {
    const split = Math.floor(tag.id / 4000) * 4000
    const dir = path.join(storage_path, 'tag-pool', String(split))
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(path.join(dir, `${tag.id}.json`), JSON.stringify(tag))
  }
  for (const item of items) {
    const split = Math.floor(item.id / 4000) * 4000
    const dir = path.join(storage_path, 'item-pool', String(split))
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(path.join(dir, `${item.id}.json`), JSON.stringify(item))
  }
  for (const [file_id, content] of Object.entries(files)) {
    const file_path = legacy_file_pool_file_path(filepool_path, file_id)
    await fs.mkdir(path.dirname(file_path), { recursive: true })
    await fs.writeFile(file_path, content)
  }
}

async function write_full_fixture(): Promise<FullFixture> {
  const page1 = await make_png(3, 2)
  const page2 = await make_png(4, 2)
  const standalone = await make_png(2, 2)
  const cover = await make_png(2, 3)
  const bt_source = await make_png(5, 3)
  const bt_front = await make_png(6, 2)
  const bt_thumb = await make_png(1, 1)
  const pdf = Buffer.from('%PDF-1.4\nlegacy attachment\n')
  const deep = Buffer.from('deep-root-bytes')

  const listing = listing_attribute(44, 'content/meme')
  const steps = steps_attribute(44, 'content/meme')
  const book_texture = {
    version: 2,
    mode: 'no-spine',
    sources: [{
      file_id: '2002.jpg',
      width: 5,
      height: 3,
      crop: { x: 0, y: 0, width: 1, height: 1 },
    }],
    assets: {
      kind: 'single',
      faces: { front: { file_id: '2003.jpg', width: 6, height: 2 } },
      thumbs: { front: { file_id: '2004.jpg', width: 1, height: 1 } },
    },
  }

  const tags = [
    { id: 7, name: 'type/manga', attributes: { quick_tag_order: 1, tag_color: 'red' } },
    { id: 9, name: 'content/a', attributes: {} },
    { id: 44, name: 'content/meme', attributes: {} },
  ]

  const items = [
    legacy_item(100, {
      title: 'Root Book',
      original: [101, 102],
      tags: [7],
      attributes: { page_direction: 'rtl', book_texture, root_marker: true },
    }),
    legacy_item(101, {
      title: 'Page 1',
      original: '1.jpg',
      parent: 100,
      tags: [9],
      cover: '2001.avif',
      cover_width: 300,
      cover_height: 450,
      attributes: { orientation: -1, width: 3, height: 2 },
      release_date: RELEASED,
    }),
    legacy_item(102, {
      title: 'Chapter',
      original: [103, 104],
      parent: 100,
      tags: [7],
    }),
    legacy_item(103, {
      title: 'Attachment',
      original: '3.pdf',
      parent: 102,
    }),
    legacy_item(104, {
      title: 'Page 2',
      original: '4.webp',
      parent: 102,
      tags: [9],
    }),
    legacy_item(120, {
      title: 'Saved Query',
      tags: [7],
      attributes: { listing, index: 0, view_mode: 'grid' },
    }),
    legacy_item(130, {
      title: 'Import Option',
      tags: [7],
      attributes: { steps, import_whiteboard: { x: 12, y: 34 } },
    }),
    legacy_item(140, {
      title: 'Standalone Image',
      original: '5.jpg',
      tags: [7],
    }),
    legacy_item(4001, {
      title: 'Deep Root',
      original: '4001.bin',
    }),
  ]

  const files: Record<string, Buffer> = {
    '1.jpg': page1,
    '4.webp': page2,
    '5.jpg': standalone,
    '2001.avif': cover,
    '2002.jpg': bt_source,
    '2003.jpg': bt_front,
    '2004.jpg': bt_thumb,
    '3.pdf': pdf,
    '4001.bin': deep,
  }
  const hashes: Record<string, string> = {}
  for (const [file_id, bytes] of Object.entries(files)) {
    hashes[file_id] = sha256_hex(bytes)
  }

  const storage_path = path.join(tmp_dir, 'legacy-storage')
  const filepool_path = path.join(storage_path, 'files')
  await write_legacy_storage_files(storage_path, items, tags, files)
  // An unreferenced orphan file must never enter the archives.
  const orphan_path = legacy_file_pool_file_path(filepool_path, '9999.jpg')
  await fs.mkdir(path.dirname(orphan_path), { recursive: true })
  await fs.writeFile(orphan_path, Buffer.from('orphan'))

  return {
    storage_path,
    filepool_path,
    items,
    tags,
    files,
    hashes,
    listing,
    steps,
    book_texture,
  }
}

type ReadArchiveResult = {
  structure: any
  files: Map<string, Buffer>
  entry_names: string[]
}

async function read_archive(archive_path: string): Promise<ReadArchiveResult> {
  let structure: any = null
  const files = new Map<string, Buffer>()
  const entry_names: string[] = []
  for await (const entry of iterate_repo_archive_entries(archive_path)) {
    const data = await collect_entry_bytes(entry.stream, entry.size)
    entry_names.push(entry.name)
    if (entry.kind === 'structure') {
      structure = JSON.parse(data.toString('utf8')) as unknown
    } else if (entry.kind === 'file' && entry.file_id !== null) {
      files.set(entry.file_id, data)
    }
  }
  if (structure === null) {
    throw new Error(`archive has no structure.json: ${archive_path}`)
  }
  return { structure, files, entry_names }
}

function validate_archive(structure: unknown, files: Map<string, Buffer>): any {
  const parsed = parse_repo_archive_structure(structure)
  const validated = validate_repo_archive_structure(parsed, {
    archive_file_paths: new Set([...files.keys()].map(file_id => `file_pool/${file_id}`)),
  })
  expect(validated.unreferenced_file_paths).toEqual([])
  return parsed
}

function rollup_item(overrides: Record<string, unknown> = {}): LegacyV2Item {
  return legacy_item(1, overrides) as unknown as LegacyV2Item
}

describe('legacy v2 loader', () => {
  it('reads item-pool and tag-pool across split directories, sorted by id', async () => {
    const fixture = await write_full_fixture()
    const loaded = await load_legacy_v2_storage(fixture.storage_path)
    expect(loaded.items.map(item => item.id)).toEqual([
      100, 101, 102, 103, 104, 120, 130, 140, 4001,
    ])
    expect(loaded.tags.map(tag => tag.id)).toEqual([7, 9, 44])
    expect(loaded.items.find(item => item.id === 4001)?.title).toBe('Deep Root')
    expect(loaded.items.find(item => item.id === 100)?.attributes.book_texture).toBeDefined()
  })

  it('reports malformed or dangling legacy references', async () => {
    const fixture = await write_full_fixture()
    const bad_dir = path.join(tmp_dir, 'bad-storage')
    const items = structuredClone(fixture.items)
    items.push(legacy_item(999, { tags: [12345] }))
    await write_legacy_storage_files(bad_dir, items, fixture.tags, {})
    await expect(load_legacy_v2_storage(bad_dir)).rejects.toThrow(/不存在的 Tag\(id=12345\)/)

    const missing_parent_dir = path.join(tmp_dir, 'bad-parent-storage')
    const bad_parent_items = [legacy_item(1, { parent: 55 })]
    await write_legacy_storage_files(missing_parent_dir, bad_parent_items, [], {})
    await expect(load_legacy_v2_storage(missing_parent_dir)).rejects.toThrow(/parent 指向不存在的 Item\(id=55\)/)

    await expect(load_legacy_v2_storage(path.join(tmp_dir, 'does-not-exist')))
      .rejects.toThrow(/找不到 legacy v2 数据目录/)
  })
})

describe('classify_legacy_v2_item', () => {
  it('classifies file leaves by image extension', () => {
    expect(classify_legacy_v2_item(rollup_item({ original: '1.jpg' })))
      .toEqual({ role: 'image', kind: null })
    expect(classify_legacy_v2_item(rollup_item({ original: '1.JPEG' })))
      .toEqual({ role: 'image', kind: null })
    expect(classify_legacy_v2_item(rollup_item({ original: '2001.avif' })))
      .toEqual({ role: 'image', kind: null })
    expect(classify_legacy_v2_item(rollup_item({ original: '3.pdf' })))
      .toEqual({ role: 'file', kind: null })
    expect(classify_legacy_v2_item(rollup_item({ original: 'attachment' })))
      .toEqual({ role: 'file', kind: null })
  })

  it('classifies child containers and special no-file entities', () => {
    expect(classify_legacy_v2_item(rollup_item({ original: [2, 3] })))
      .toEqual({ role: 'entity', kind: 'manga' })
    expect(classify_legacy_v2_item(rollup_item({ original: [] })))
      .toEqual({ role: 'entity', kind: 'manga' })
    expect(classify_legacy_v2_item(rollup_item({ attributes: { listing: '{}' } })))
      .toEqual({ role: 'entity', kind: 'saved-query' })
    expect(classify_legacy_v2_item(rollup_item({ attributes: { steps: '[]' } })))
      .toEqual({ role: 'entity', kind: 'import-option' })
    expect(classify_legacy_v2_item(rollup_item({ attributes: { import_whiteboard: { x: 1, y: 2 } } })))
      .toEqual({ role: 'entity', kind: 'import-option' })
  })

  it('applies the documented precedence and throws for unknown shapes', () => {
    expect(classify_legacy_v2_item(rollup_item({
      original: [2],
      attributes: { listing: '{}' },
    }))).toEqual({ role: 'entity', kind: 'manga' })
    expect(classify_legacy_v2_item(rollup_item({
      original: '1.jpg',
      attributes: { listing: '{}' },
    }))).toEqual({ role: 'image', kind: null })

    expect(() => classify_legacy_v2_item(rollup_item({ attributes: {} })))
      .toThrow(/无法归类 legacy Item\(id=1/)
    expect(() => classify_legacy_v2_item(rollup_item({ attributes: { unrelated: true } })))
      .toThrow(/请先显式确定其 role\/kind/)
  })
})

describe('legacy path and filename helpers', () => {
  it('maps old FileIDs to the split-2000 file pool path', () => {
    const pool = path.join(tmp_dir, 'files')
    expect(legacy_file_pool_file_path(pool, '0.jpg')).toBe(path.join(pool, '0', '0.jpg'))
    expect(legacy_file_pool_file_path(pool, '1999.jpg')).toBe(path.join(pool, '0', '1999.jpg'))
    expect(legacy_file_pool_file_path(pool, '2000.jpg')).toBe(path.join(pool, '2000', '2000.jpg'))
    expect(legacy_file_pool_file_path(pool, '2001.avif')).toBe(path.join(pool, '2000', '2001.avif'))
    expect(legacy_file_pool_file_path(pool, '4001.bin')).toBe(path.join(pool, '4000', '4001.bin'))

    expect(() => legacy_file_pool_file_path(pool, 'not-a-number.jpg')).toThrow(/非法 legacy FileID/)
    expect(() => legacy_file_pool_file_path(pool, '../evil.jpg')).toThrow(/非法 legacy FileID/)
  })

  it('sanitizes titles and makes unique .repo.tar filenames', () => {
    expect(sanitize_legacy_archive_filename_part('  A/B:C?  ')).toBe('ABC')
    expect(sanitize_legacy_archive_filename_part('CON')).toBe('')
    expect(sanitize_legacy_archive_filename_part('... ')).toBe('')
    expect(make_legacy_archive_filename('Root Book')).toBe('Root Book.repo.tar')
    expect(make_legacy_archive_filename('???')).toBe('untitled.repo.tar')

    const used = new Set<string>()
    expect(make_unique_legacy_archive_filename('Same', used)).toBe('Same.repo.tar')
    expect(make_unique_legacy_archive_filename('Same', used)).toBe('Same(1).repo.tar')
    expect(make_unique_legacy_archive_filename('same', used)).toBe('same(2).repo.tar')
    expect(make_unique_legacy_archive_filename('other', used)).toBe('other.repo.tar')
  })
})

describe('legacy tree planning and structure building', () => {
  it('plans one DFS tree per top-level root and resolves selected items to their root', async () => {
    const fixture = await write_full_fixture()
    const { items } = await load_legacy_v2_storage(fixture.storage_path)
    const by_id = new Map<number, LegacyV2Item>(items.map(item => [item.id as number, item]))

    expect(resolve_legacy_v2_root(104, by_id).id).toBe(100)
    expect(resolve_legacy_v2_root(100, by_id).id).toBe(100)

    const trees = plan_legacy_v2_export_trees(items)
    expect(trees.map(tree => tree.root.id)).toEqual([100, 120, 130, 140, 4001])
    expect(trees.map(tree => tree.items.length)).toEqual([5, 1, 1, 1, 1])
    expect(trees[0]!.items.map(item => item.id)).toEqual([100, 101, 102, 103, 104])
    expect(collect_legacy_v2_tree(100, by_id).map(item => item.id))
      .toEqual([100, 101, 102, 103, 104])

    const selected = plan_legacy_v2_export_trees(items, 104)
    expect(selected).toHaveLength(1)
    expect(selected[0]!.root.id).toBe(100)
    expect(selected[0]!.items.map(item => item.id)).toEqual([100, 101, 102, 103, 104])

    expect(() => plan_legacy_v2_export_trees(items, 99999)).toThrow(/找不到 legacy Item\(id=99999\)/)
  })

  it('builds a valid archive-v2 structure for the root tree, keeping old FileIDs and all tags', async () => {
    const fixture = await write_full_fixture()
    const { items, tags } = await load_legacy_v2_storage(fixture.storage_path)
    const trees = plan_legacy_v2_export_trees(items, 100)
    const tree = trees[0]!
    const built = build_legacy_v2_archive_structure({
      root: tree.root,
      items: tree.items,
      tags,
      exported_at: EXPORTED,
    })

    expect(built.file_ids).toEqual([
      '1.jpg', '2001.avif', '2002.jpg', '2003.jpg', '2004.jpg', '3.pdf', '4.webp',
    ])
    const structure = built.structure
    expect(structure.format).toBe('myrepository-repo')
    expect(structure.version).toBe(2)
    expect(structure.exported_at).toBe(EXPORTED)
    expect(structure.root).toBe('item-1')
    expect(structure.items.map(item => [
      item.key, item.source_id, item.role, item.kind, item.children,
    ])).toEqual([
      ['item-1', 100, 'entity', 'manga', ['item-2', 'item-3']],
      ['item-2', 101, 'image', null, []],
      ['item-3', 102, 'entity', 'manga', ['item-4', 'item-5']],
      ['item-4', 103, 'file', null, []],
      ['item-5', 104, 'image', null, []],
    ])
    expect(structure.items[0]!.attributes).toEqual({
      page_direction: 'rtl',
      book_texture: fixture.book_texture,
      root_marker: true,
    })
    expect(structure.items[1]).toMatchObject({
      title: 'Page 1',
      file: 'file_pool/1.jpg',
      cover: 'file_pool/2001.avif',
      cover_width: 300,
      cover_height: 450,
      tags: ['content/a'],
      release_date: RELEASED,
      attributes: { orientation: -1, width: 3, height: 2 },
    })
    expect(structure.items[3]).toMatchObject({
      title: 'Attachment',
      file: 'file_pool/3.pdf',
      role: 'file',
      kind: null,
    })
    expect(structure.items[4]).toMatchObject({
      title: 'Page 2',
      file: 'file_pool/4.webp',
      role: 'image',
      kind: null,
      tags: ['content/a'],
    })
    expect(structure.tags.map(tag => [tag.source_id, tag.name])).toEqual([
      [7, 'type/manga'],
      [9, 'content/a'],
      [44, 'content/meme'],
    ])
    // Self-validation succeeds with the legacy FileID-named pool files.
    validate_archive(structure, new Map(built.file_ids.map(id => [id, Buffer.alloc(0)])))

    // Singleton roots: image/file leaves and no-file entity kinds.
    const image_tree = plan_legacy_v2_export_trees(items, 140)[0]!
    const image_built = build_legacy_v2_archive_structure({
      root: image_tree.root,
      items: image_tree.items,
      tags,
      exported_at: EXPORTED,
    })
    expect(image_built.structure.items[0]).toMatchObject({
      source_id: 140,
      role: 'image',
      kind: null,
      file: 'file_pool/5.jpg',
      children: [],
    })

    const query_tree = plan_legacy_v2_export_trees(items, 120)[0]!
    const query_built = build_legacy_v2_archive_structure({
      root: query_tree.root,
      items: query_tree.items,
      tags,
      exported_at: EXPORTED,
    })
    expect(query_built.structure.items[0]).toMatchObject({
      source_id: 120,
      role: 'entity',
      kind: 'saved-query',
      file: null,
      children: [],
    })
    expect(query_built.file_ids).toEqual([])
  })
})

describe('export_legacy_v2_archives', () => {
  it('exports and remaps an image referenced only by an editable spine', async () => {
    const fixture = await write_full_fixture()
    const illustration = await make_png(28, 32)
    const source = { file_id: '2005.png', width: 28, height: 32, crop: { x: 0.1, y: 0.25, width: 0.5, height: 14 / 32 } }
    fixture.book_texture.spine_design = {
      thickness: 36, background: '#eeeeee', mark_color: '#bb403e',
      layers: [{
        kind: 'image', source, x: 0.5, y: 0.6, width: 0.8,
        clip_shape: 'circle', rotation: 90,
      }],
    }
    await write_legacy_storage_files(fixture.storage_path, fixture.items, fixture.tags, { '2005.png': illustration })
    const out_dir = path.join(tmp_dir, 'spine-archive')
    await export_legacy_v2_archives({
      storage_path: fixture.storage_path, filepool_path: fixture.filepool_path,
      root_id: 100, out_dir, exported_at: EXPORTED,
    })
    const archive_path = path.join(out_dir, 'Root Book.repo.tar')
    expect((await read_archive(archive_path)).files.get('2005.png')).toEqual(illustration)
    const storage_path = path.join(tmp_dir, 'spine-restored')
    await import_repo_archive({ archive_path, storage_path })
    const db = open_v3_database(path.join(storage_path, 'myrepository.db'))
    try {
      const row = db.prepare('SELECT attributes FROM items WHERE id = 100').get() as { attributes: string }
      const design = JSON.parse(row.attributes).book_texture.spine_design
      expect(design.layers[0].source).toEqual({ ...source, file_id: sha256_hex(illustration) })
      expect(design.layers[0].clip_shape).toBe('circle')
      expect(design.layers[0].rotation).toBe(90)
      expect(design.mark_color).toBe('#bb403e')
      expect(design.thickness).toBe(36)
    } finally {
      db.close()
    }
  })

  it('exports one archive per top-level root and round-trips through the v3 importer', async () => {
    const fixture = await write_full_fixture()
    const out_dir = path.join(tmp_dir, 'export-out')

    const report = await export_legacy_v2_archives({
      storage_path: fixture.storage_path,
      filepool_path: fixture.filepool_path,
      out_dir,
      exported_at: EXPORTED,
    })

    expect(report.exported_at).toBe(EXPORTED)
    expect(report.legacy_item_count).toBe(9)
    expect(report.legacy_tag_count).toBe(3)
    expect(report.archive_count).toBe(5)
    expect(report.archives.map(archive => [
      archive.root_id,
      archive.root_title,
      archive.archive_filename,
      archive.root_role,
      archive.root_kind,
      archive.item_count,
      archive.file_count,
    ])).toEqual([
      [100, 'Root Book', 'Root Book.repo.tar', 'entity', 'manga', 5, 7],
      [120, 'Saved Query', 'Saved Query.repo.tar', 'entity', 'saved-query', 1, 0],
      [130, 'Import Option', 'Import Option.repo.tar', 'entity', 'import-option', 1, 0],
      [140, 'Standalone Image', 'Standalone Image.repo.tar', 'image', null, 1, 1],
      [4001, 'Deep Root', 'Deep Root.repo.tar', 'file', null, 1, 1],
    ])
    expect(report.warnings).toEqual([])

    // --- Root Book archive content ------------------------------------------------
    const root_archive = await read_archive(path.join(out_dir, 'Root Book.repo.tar'))
    expect(root_archive.entry_names).toEqual([
      'structure.json',
      'file_pool/',
      'file_pool/1.jpg',
      'file_pool/2001.avif',
      'file_pool/2002.jpg',
      'file_pool/2003.jpg',
      'file_pool/2004.jpg',
      'file_pool/3.pdf',
      'file_pool/4.webp',
    ])
    const root_structure = validate_archive(root_archive.structure, root_archive.files)
    expect(root_structure.tags).toEqual([
      { source_id: 7, name: 'type/manga', attributes: { quick_tag_order: 1, tag_color: 'red' } },
      { source_id: 9, name: 'content/a', attributes: {} },
      { source_id: 44, name: 'content/meme', attributes: {} },
    ])
    for (const [file_id, bytes] of Object.entries(fixture.files)) {
      if (file_id === '5.jpg' || file_id === '4001.bin') {
        continue
      }
      expect(root_archive.files.get(file_id)).toEqual(bytes)
    }
    expect(root_archive.files.has('9999.jpg')).toBe(false)

    // --- No-file and singleton archives -------------------------------------------
    const query_archive = await read_archive(path.join(out_dir, 'Saved Query.repo.tar'))
    validate_archive(query_archive.structure, query_archive.files)
    expect(query_archive.structure.items).toHaveLength(1)
    expect(query_archive.structure.items[0]).toMatchObject({
      source_id: 120,
      role: 'entity',
      kind: 'saved-query',
      tags: ['type/manga'],
      children: [],
      file: null,
    })
    expect(query_archive.structure.items[0].attributes.listing).toBe(fixture.listing)
    expect(query_archive.structure.items[0].attributes).toEqual(fixture.items[5]!.attributes)
    expect(query_archive.files.size).toBe(0)

    const option_archive = await read_archive(path.join(out_dir, 'Import Option.repo.tar'))
    validate_archive(option_archive.structure, option_archive.files)
    expect(option_archive.structure.items[0]).toMatchObject({
      source_id: 130,
      role: 'entity',
      kind: 'import-option',
    })
    expect(option_archive.structure.items[0].attributes).toEqual(fixture.items[6]!.attributes)

    const image_archive = await read_archive(path.join(out_dir, 'Standalone Image.repo.tar'))
    validate_archive(image_archive.structure, image_archive.files)
    expect(image_archive.structure.items[0]).toMatchObject({
      source_id: 140,
      role: 'image',
      kind: null,
      file: 'file_pool/5.jpg',
      children: [],
    })

    const file_archive = await read_archive(path.join(out_dir, 'Deep Root.repo.tar'))
    validate_archive(file_archive.structure, file_archive.files)
    expect(file_archive.structure.items[0]).toMatchObject({
      source_id: 4001,
      role: 'file',
      kind: null,
      file: 'file_pool/4001.bin',
      children: [],
    })

    // --- Round-trip every archive through the v3 importer -------------------------
    const expected_counts: Record<number, number> = { 100: 5, 120: 1, 130: 1, 140: 1, 4001: 1 }
    for (const archive of report.archives) {
      const storage_path = path.join(tmp_dir, 'roundtrip', String(archive.root_id))
      const imported = await import_repo_archive({
        archive_path: archive.archive_path,
        storage_path,
        now: 1_800_000_000_000,
      })
      expect(imported.item_count).toBe(expected_counts[archive.root_id])
      expect(imported.unreferenced_files).toEqual([])
      expect(imported.tag_count).toBe(3)
      const db = open_v3_database(path.join(storage_path, 'myrepository.db'))
      try {
        const item_ids = (db.prepare("SELECT id FROM items WHERE role <> 'tag' ORDER BY id").all() as Array<{ id: number }>)
          .map(row => Number(row.id))
        expect(item_ids).toEqual(
          archive.root_id === 100 ? [100, 101, 102, 103, 104] : [archive.root_id],
        )
        const tags = db.prepare("SELECT id, title FROM items WHERE role = 'tag' ORDER BY id").all() as Array<{ id: number; title: string }>
        expect(tags.map(tag => [Number(tag.id), tag.title])).toEqual([
          [7, 'type/manga'], [9, 'content/a'], [44, 'content/meme'],
        ])
      } finally {
        db.close()
      }
    }

    // --- Deep checks on the imported root tree -----------------------------------
    const import_report = await import_repo_archive({
      archive_path: path.join(out_dir, 'Root Book.repo.tar'),
      storage_path: path.join(tmp_dir, 'roundtrip-root100-deep'),
      now: 1_800_000_000_000,
    })
    expect(import_report.item_count).toBe(5)
    expect(import_report.item_tag_count).toBe(4)
    expect(import_report.archive_file_count).toBe(7)
    expect(import_report.blob_count).toBe(7)
    expect(import_report.deduped_file_count).toBe(0)
    expect(import_report.cover_reference_count).toBe(1)
    expect(import_report.book_texture_item_count).toBe(1)
    expect(import_report.book_texture_file_ref_count).toBe(3)

    const deep_db = open_v3_database(path.join(tmp_dir, 'roundtrip-root100-deep', 'myrepository.db'))
    try {
      const items = deep_db.prepare(
        "SELECT id, role, kind, parent_id, order_index, blob_id, attributes FROM items WHERE role <> 'tag' ORDER BY id",
      ).all() as Array<Record<string, any>>
      expect(items.map(item => [
        Number(item.id), item.role, item.kind,
        item.parent_id === null ? null : Number(item.parent_id),
        item.order_index === null ? null : Number(item.order_index),
      ])).toEqual([
        [100, 'entity', 'manga', null, null],
        [101, 'image', null, 100, 0],
        [102, 'entity', 'manga', 100, 1],
        [103, 'file', null, 102, 0],
        [104, 'image', null, 102, 1],
      ])
      expect(items[0]!.blob_id).toBeNull()
      expect(items[1]!.blob_id).toBe(fixture.hashes['1.jpg'])
      expect(items[2]!.blob_id).toBeNull()
      expect(items[3]!.blob_id).toBe(fixture.hashes['3.pdf'])
      expect(items[4]!.blob_id).toBe(fixture.hashes['4.webp'])

      const root_attributes = JSON.parse(items[0]!.attributes) as Record<string, any>
      expect(root_attributes.page_direction).toBe('rtl')
      expect(root_attributes.root_marker).toBe(true)
      // book_texture field names are kept, values become content-addressed blob ids.
      const book_texture = root_attributes.book_texture
      expect(book_texture.sources[0].file_id).toBe(fixture.hashes['2002.jpg'])
      expect(book_texture.assets.faces.front.file_id).toBe(fixture.hashes['2003.jpg'])
      expect(book_texture.assets.thumbs.front.file_id).toBe(fixture.hashes['2004.jpg'])
      expect(book_texture.sources[0].width).toBe(5)
      expect(JSON.stringify(book_texture)).not.toMatch(/200[234]\.jpg/)
      expect(JSON.stringify(book_texture)).not.toContain('blob_id')

      const blobs = deep_db.prepare(
        'SELECT id, size, mime, width, height FROM blobs ORDER BY id',
      ).all() as Array<Record<string, any>>
      const by_id = new Map(blobs.map(blob => [String(blob.id), blob]))
      expect(by_id.get(fixture.hashes['1.jpg'])).toMatchObject({
        mime: 'image/png', width: 3, height: 2, size: fixture.files['1.jpg']!.length,
      })
      expect(by_id.get(fixture.hashes['3.pdf'])).toMatchObject({
        mime: 'application/pdf', width: null, height: null,
      })

      const item_tags = deep_db.prepare(
        'SELECT item_id, tag_id, position FROM item_tags ORDER BY item_id, position',
      ).all() as Array<Record<string, any>>
      expect(item_tags.map(row => [Number(row.item_id), Number(row.tag_id), Number(row.position)]))
        .toEqual([[100, 7, 0], [101, 9, 0], [102, 7, 0], [104, 9, 0]])
    } finally {
      deep_db.close()
    }
  })

  it('exports only the selected tree and resolves a non-root selection to its top-level ancestor', async () => {
    const fixture = await write_full_fixture()

    const selected_out = path.join(tmp_dir, 'selected-out')
    const report = await export_legacy_v2_archives({
      storage_path: fixture.storage_path,
      filepool_path: fixture.filepool_path,
      out_dir: selected_out,
      root_id: 104,
      exported_at: EXPORTED,
    })
    expect(report.archive_count).toBe(1)
    expect(report.archives[0]!.root_id).toBe(100)
    expect(report.archives[0]!.archive_filename).toBe('Root Book.repo.tar')
    expect(report.archives[0]!.item_count).toBe(5)
    expect(report.warnings).toEqual([
      'Item(id=104) 不是顶层 root，已导出其顶层祖先 Item(id=100) 的整棵树',
    ])
    expect(await fs.readdir(selected_out)).toEqual(['Root Book.repo.tar'])

    const root_out = path.join(tmp_dir, 'root-out')
    const root_report = await export_legacy_v2_archives({
      storage_path: fixture.storage_path,
      filepool_path: fixture.filepool_path,
      out_dir: root_out,
      root_id: 140,
      exported_at: EXPORTED,
    })
    expect(root_report.archive_count).toBe(1)
    expect(root_report.archives[0]!.root_id).toBe(140)
    expect(root_report.archives[0]!.root_role).toBe('image')
    expect(root_report.warnings).toEqual([])
    expect(await fs.readdir(root_out)).toEqual(['Standalone Image.repo.tar'])

    await expect(export_legacy_v2_archives({
      storage_path: fixture.storage_path,
      filepool_path: fixture.filepool_path,
      out_dir: path.join(tmp_dir, 'missing-root-out'),
      root_id: 99999,
    })).rejects.toThrow(/找不到 legacy Item\(id=99999\)/)
  })

  it('rejects unknown classifications before writing any archive', async () => {
    const fixture = await write_full_fixture()
    await fs.writeFile(
      path.join(fixture.storage_path, 'item-pool', '0', '150.json'),
      JSON.stringify(legacy_item(150, { title: 'Mystery Item', attributes: { unrelated: true } })),
    )
    const out_dir = path.join(tmp_dir, 'unknown-out')

    await expect(export_legacy_v2_archives({
      storage_path: fixture.storage_path,
      filepool_path: fixture.filepool_path,
      out_dir,
    })).rejects.toThrow(/无法归类 legacy Item\(id=150/)
    await expect(fs.readdir(out_dir)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('fails before writing if a referenced legacy file is missing', async () => {
    const fixture = await write_full_fixture()
    await fs.rm(path.join(fixture.filepool_path, '0', '1.jpg'))
    const out_dir = path.join(tmp_dir, 'missing-file-out')

    await expect(export_legacy_v2_archives({
      storage_path: fixture.storage_path,
      filepool_path: fixture.filepool_path,
      out_dir,
    })).rejects.toThrow(/缺少被引用的 legacy 文件.*1\.jpg/)
    await expect(fs.readdir(out_dir)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('rejects shared children, cycles, unreachable items and inconsistent parent links', async () => {
    const fixture = await write_full_fixture()
    const { items, tags } = await load_legacy_v2_storage(fixture.storage_path)

    const shared = structuredClone(items)
    shared.find(item => item.id === 102)!.original = [103, 104, 101] as any
    const shared_dir = path.join(tmp_dir, 'shared')
    await write_legacy_storage_files(shared_dir, shared, tags, {})
    await expect(export_legacy_v2_archives({
      storage_path: shared_dir, filepool_path: path.join(shared_dir, 'files'), out_dir: path.join(tmp_dir, 'shared-out'),
    })).rejects.toThrow(/共享子项|重复 children/)

    const cycle = structuredClone(items)
    cycle.find(item => item.id === 102)!.original = [103, 104, 100] as any
    const cycle_dir = path.join(tmp_dir, 'cycle')
    await write_legacy_storage_files(cycle_dir, cycle, tags, {})
    await expect(export_legacy_v2_archives({
      storage_path: cycle_dir, filepool_path: path.join(cycle_dir, 'files'), out_dir: path.join(tmp_dir, 'cycle-out'),
    })).rejects.toThrow(/环|不一致/)

    const unreachable_dir = path.join(tmp_dir, 'unreachable')
    await write_legacy_storage_files(
      unreachable_dir,
      [...items, legacy_item(160, { title: 'Lost', parent: 102 })],
      tags,
      {},
    )
    await expect(export_legacy_v2_archives({
      storage_path: unreachable_dir, filepool_path: path.join(unreachable_dir, 'files'), out_dir: path.join(tmp_dir, 'unreachable-out'),
    })).rejects.toThrow(/无法从任何顶层 Root 到达.*160/)

    const bad_parent_dir = path.join(tmp_dir, 'bad-parent')
    const bad_parent = structuredClone(items)
    bad_parent.find(item => item.id === 104)!.parent = 100
    await write_legacy_storage_files(bad_parent_dir, bad_parent, tags, {})
    await expect(export_legacy_v2_archives({
      storage_path: bad_parent_dir, filepool_path: path.join(bad_parent_dir, 'files'), out_dir: path.join(tmp_dir, 'bad-parent-out'),
    })).rejects.toThrow(/parent\(100\).*不一致/)
  })
})

describe('legacy export → multi-archive v3 import', () => {
  it('imports several legacy roots together and appends the rest into one storage', async () => {
    const fixture = await write_full_fixture()
    const out_dir = path.join(tmp_dir, 'combined-export-out')
    const export_report = await export_legacy_v2_archives({
      storage_path: fixture.storage_path,
      filepool_path: fixture.filepool_path,
      out_dir,
      exported_at: EXPORTED,
    })
    expect(export_report.archive_count).toBe(5)
    const archive_by_root = new Map(
      export_report.archives.map(archive => [archive.root_id, archive.archive_path]),
    )
    const storage_path = path.join(tmp_dir, 'combined-v3')
    const config_path = await write_test_runtime_config(tmp_dir, storage_path)

    // First batch through the multi-archive CLI: root 100 (5 items) + saved query 120.
    const cli_out: string[] = []
    const cli_err: string[] = []
    const first_code = await run_import_repo_cli(
      [
        archive_by_root.get(100)!,
        archive_by_root.get(120)!,
        '--storage', storage_path,
        '--config', config_path,
        '--json',
      ],
      { stdout: text => { cli_out.push(text) }, stderr: text => { cli_err.push(text) } },
    )
    expect(first_code).toBe(0)
    expect(cli_err).toEqual([])
    const first = JSON.parse(cli_out.join('')) as Record<string, any>
    expect(first.mode).toBe('fresh')
    expect(first.archive_count).toBe(2)
    expect(first.item_count).toBe(6)
    expect(first.items_by_role).toEqual({ entity: 3, image: 2, file: 1 })
    expect(first.tag_count).toBe(3)
    expect(first.new_tag_count).toBe(3)
    expect(first.item_tag_count).toBe(5)
    expect(first.archive_file_count).toBe(7)
    expect(first.blob_count).toBe(7)
    expect(first.new_blob_count).toBe(7)
    expect(first.storage_counts).toEqual({
      items: 6, tags: 3, item_tags: 5, blobs: 7, item_thumbnails: 0,
    })
    expect(first.archives.map((archive: any) => archive.root_item_id)).toEqual([100, 120])

    // Append the remaining three roots (130 entity/import-option + 140 image root + 4001 file root).
    const second = await import_repo_archives({
      archive_paths: [
        archive_by_root.get(130)!,
        archive_by_root.get(140)!,
        archive_by_root.get(4001)!,
      ],
      storage_path,
    })
    expect(second.mode).toBe('append')
    expect(second.archive_count).toBe(3)
    expect(second.item_count).toBe(3)
    expect(second.items_by_role).toEqual({ entity: 1, image: 1, file: 1 })
    expect(second.tag_count).toBe(3)
    expect(second.new_tag_count).toBe(0)
    expect(second.item_tag_count).toBe(2)
    expect(second.archive_file_count).toBe(2)
    expect(second.blob_count).toBe(2)
    expect(second.new_blob_count).toBe(2)
    expect(second.storage_counts).toEqual({
      items: 9, tags: 3, item_tags: 7, blobs: 9, item_thumbnails: 0,
    })
    expect(second.archives.map(archive => archive.root_item_id)).toEqual([130, 140, 4001])
    expect(second.warnings).toEqual([])
    expect((await fs.readdir(tmp_dir)).filter(
      name => name.includes('.import-') || name.includes('.pre-import-'),
    )).toEqual([])

    const db = open_v3_database(path.join(storage_path, 'myrepository.db'))
    try {
      const items = db.prepare(
        "SELECT id, role, kind, parent_id, order_index, blob_id, attributes FROM items WHERE role <> 'tag' ORDER BY id",
      ).all() as Array<Record<string, any>>
      expect(items.map(item => Number(item.id))).toEqual([
        100, 101, 102, 103, 104, 120, 130, 140, 4001,
      ])
      const roots = db.prepare(
        "SELECT id, role, kind FROM items WHERE parent_id IS NULL AND role <> 'tag' ORDER BY id",
      ).all() as Array<Record<string, any>>
      expect(roots.map(root => [Number(root.id), root.role, root.kind])).toEqual([
        [100, 'entity', 'manga'],
        [120, 'entity', 'saved-query'],
        [130, 'entity', 'import-option'],
        [140, 'image', null],
        [4001, 'file', null],
      ])

      const root100 = items.find(item => Number(item.id) === 100)!
      const root100_attrs = JSON.parse(root100.attributes) as Record<string, any>
      expect(root100_attrs.book_texture.sources[0].file_id).toBe(fixture.hashes['2002.jpg'])
      expect(root100_attrs.book_texture.assets.faces.front.file_id).toBe(fixture.hashes['2003.jpg'])
      expect(JSON.stringify(root100_attrs.book_texture)).not.toMatch(/200[234]\.jpg/)

      const root120 = items.find(item => Number(item.id) === 120)!
      expect(JSON.parse(root120.attributes).listing).toBe(fixture.listing)

      const tag_rows = db.prepare("SELECT id, title FROM items WHERE role = 'tag' ORDER BY id").all() as Array<Record<string, any>>
      expect(tag_rows.map(tag => [Number(tag.id), tag.title])).toEqual([
        [7, 'type/manga'], [9, 'content/a'], [44, 'content/meme'],
      ])
      const links = db.prepare(
        'SELECT item_id, tag_id, position FROM item_tags ORDER BY item_id, position',
      ).all() as Array<Record<string, any>>
      expect(links).toHaveLength(7)
      expect(Number((db.prepare('SELECT count(*) AS count FROM blobs').get() as { count: number }).count))
        .toBe(9)
      expect(check_v3_database(db).foreign_key_violations).toEqual([])
      expect(check_v3_database(db).integrity).toEqual(['ok'])
    } finally {
      db.close()
    }
  })
})

describe('export-legacy-v2 CLI', () => {
  it('parses positional and flag forms', () => {
    expect(parse_export_legacy_cli_args([
      '--storage', 'legacy', '--filepool', 'files', '--out', 'out', '--root', '100', '--json',
    ])).toEqual({
      storage_path: 'legacy',
      filepool_path: 'files',
      out_dir: 'out',
      root_id: 100,
      json: true,
      help: false,
    })
    expect(parse_export_legacy_cli_args(['legacy', 'out'])).toMatchObject({
      storage_path: 'legacy',
      out_dir: 'out',
      filepool_path: null,
      root_id: null,
    })
    expect(parse_export_legacy_cli_args(['--storage=legacy', '-o', 'out'])).toMatchObject({
      storage_path: 'legacy',
      out_dir: 'out',
    })
    expect(parse_export_legacy_cli_args(['legacy', '--out', 'out'])).toMatchObject({
      storage_path: 'legacy',
      out_dir: 'out',
    })
    expect(parse_export_legacy_cli_args(['--help'])).toMatchObject({ help: true })
    expect(() => parse_export_legacy_cli_args(['--root', 'abc'])).toThrow(/正整数/)
    expect(() => parse_export_legacy_cli_args(['--unknown'])).toThrow(/未知选项/)
    expect(() => parse_export_legacy_cli_args(['a', 'b', 'c'])).toThrow(/多余/)
    expect(() => parse_export_legacy_cli_args(['--storage', 'a', 'b', '--out', 'c'])).toThrow(/不能同时/)
  })

  it('prints usage, handles bad args and runs an export with --json', async () => {
    const fixture = await write_full_fixture()
    const out_dir = path.join(tmp_dir, 'cli-out')
    const out: string[] = []
    const err: string[] = []
    const io = {
      stdout: (text: string) => { out.push(text) },
      stderr: (text: string) => { err.push(text) },
    }

    expect(await run_export_legacy_cli(['--help'], io)).toBe(0)
    expect(out.join('')).toContain('用法:')

    expect(await run_export_legacy_cli(['--unknown'], io)).toBe(2)
    expect(await run_export_legacy_cli(['--storage', fixture.storage_path], io)).toBe(2)
    expect(err.join('')).toMatch(/参数错误|缺少输出目录/)

    out.length = 0
    err.length = 0
    const code = await run_export_legacy_cli([
      '--storage', fixture.storage_path,
      '--filepool', fixture.filepool_path,
      '--out', out_dir,
      '--root', '120',
      '--json',
    ], io)
    expect(code).toBe(0)
    expect(err).toEqual([])
    const report = JSON.parse(out.join('')) as Record<string, any>
    expect(report.archive_count).toBe(1)
    expect(report.archives[0].root_id).toBe(120)
    expect(report.archives[0].root_kind).toBe('saved-query')
    expect(await fs.readdir(out_dir)).toEqual(['Saved Query.repo.tar'])

    // Human-readable run with positional args.
    const human_out = path.join(tmp_dir, 'cli-human-out')
    out.length = 0
    err.length = 0
    const human_code = await run_export_legacy_cli(
      [fixture.storage_path, human_out, '--filepool', fixture.filepool_path, '--root', '140'],
      io,
    )
    expect(human_code).toBe(0)
    expect(err).toEqual([])
    expect(out.join('')).toContain('导出完成。')
    expect(out.join('')).toContain('Standalone Image.repo.tar')
    expect(await fs.readdir(human_out)).toEqual(['Standalone Image.repo.tar'])

    // A failed export reports exit code 1.
    out.length = 0
    err.length = 0
    const failed_code = await run_export_legacy_cli([
      '--storage', fixture.storage_path,
      '--filepool', fixture.filepool_path,
      '--out', path.join(tmp_dir, 'cli-fail-out'),
      '--root', '99999',
    ], io)
    expect(failed_code).toBe(1)
    expect(err.join('')).toContain('导出失败')
  })
})
