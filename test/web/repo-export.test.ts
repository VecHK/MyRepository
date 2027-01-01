import {
  itemID,
  tagID,
  type Attributes,
  type Item,
  type ItemCover,
  type ItemID,
  type ItemRole,
  type TagID,
} from '../../src/shared/item'
import type { Tag } from '../../src/shared/tag'
import {
  REPO_EXPORT_FORMAT,
  REPO_EXPORT_VERSION,
} from '../../src/shared/repo-export'
import {
  build_repo_export_structure,
  collect_export_tree,
  resolve_export_root,
} from '../../src/web/views/Library/shared/repo-export'
import { validate_repo_archive_structure } from '../../src/server/archive/validate'
import { parse_repo_archive_structure } from '../../src/server/archive/schema'
import { fromAttributes } from '../../src/server/gc/references'
import { makeBlob, makeCover, makeItemView } from './item-view-fixtures'

function identity(id: number, alias: string | null = null) {
  return { global_id: `aaaa0000-0000-4000-8000-${String(id).padStart(12, '0')}`, alias }
}

function make_item({
  id,
  title,
  role = 'entity',
  kind = role === 'entity' ? 'manga' : null,
  children = [],
  parent_id = null,
  blob_id = null,
  cover = null,
  tags = [],
  attributes = {},
  release_date = '2024-01-01T00:00:00.000Z',
  create_date = '2024-02-01T00:00:00.000Z',
  update_date = '2024-03-01T00:00:00.000Z',
}: {
  id: number
  title: string
  role?: ItemRole
  kind?: string | null
  children?: ItemID[]
  parent_id?: ItemID | null
  blob_id?: string | null
  cover?: ItemCover | null
  tags?: TagID[]
  attributes?: Attributes
  release_date?: string | null
  create_date?: string
  update_date?: string
}): Item {
  return makeItemView({
    id: itemID(id),
    ...identity(id),
    title,
    role,
    kind,
    children,
    parent_id,
    blob_id,
    blob: blob_id === null ? null : makeBlob(blob_id),
    cover,
    tags,
    attributes,
    release_date: release_date === null ? null : new Date(release_date),
    create_date: new Date(create_date),
    update_date: new Date(update_date),
  })
}

const tag_a: Tag = {
  id: tagID(7),
  ...identity(7, 'tags/manga'),
  title: 'type/manga',
  attributes: { color: 'red', reference_count: 1 },
} as Tag
const tag_b: Tag = {
  id: tagID(9),
  ...identity(9),
  title: 'content/a',
  attributes: {},
} as Tag
const tag_unused: Tag = {
  id: tagID(11),
  ...identity(11),
  title: 'unused',
  attributes: {},
} as Tag

function make_tree(): Item[] {
  return [
    make_item({
      id: 1,
      title: 'Root',
      children: [itemID(2), itemID(3), itemID(5)],
      attributes: { root_attr: true },
    }),
    make_item({
      id: 2,
      title: 'Page A',
      role: 'image',
      blob_id: '20.jpg',
      parent_id: itemID(1),
      cover: makeCover(2, 300, 420, '20.cover.avif'),
      tags: [tag_a.id],
      attributes: {
        book_texture: {
          version: 1,
          mode: 'no-spine',
          image_width: 100,
          image_height: 100,
          front_file_id: 'bt-front.jpg',
          back_file_id: 'bt-back.jpg',
        },
      },
      release_date: '2020-01-02T00:00:00.000Z',
    }),
    make_item({
      id: 3,
      title: 'Group',
      parent_id: itemID(1),
      children: [itemID(4)],
    }),
    make_item({
      id: 4,
      title: 'Nested',
      role: 'image',
      blob_id: '22.jpg',
      parent_id: itemID(3),
      tags: [tag_b.id, tag_a.id],
    }),
    make_item({
      id: 5,
      title: 'No File',
      kind: 'saved-query',
      parent_id: itemID(1),
    }),
  ]
}

function loader_for(items: Item[]) {
  const by_id = new Map(items.map(item => [item.id, item]))
  return async (ids: ItemID[]) => ids.map(id => by_id.get(id) as Item)
}

test('current archives normalize original, cover and texture references to the public ID', async () => {
  const hash = 'a'.repeat(64)
  const id = `$blob_${hash}`
  const root = make_item({
    id: 1, title: 'image', role: 'image', blob_id: hash,
    cover: { image_id: itemID(1), blob_id: id, width: 10, height: 10 },
    attributes: { custom: hash, book_texture: { version: 1, mode: 'no-spine', front_file_id: hash, back_file_id: null } },
  })
  const tree = await collect_export_tree(root, loader_for([root]))
  expect(tree.files.map(entry => entry.file_id)).toEqual([id])
  const archive = build_repo_export_structure({ root, items: tree.items, tags: [], exported_at: new Date().toISOString() })
  expect(archive.items[0]).toMatchObject({
    file: `file_pool/${id}`, cover: `file_pool/${id}`,
    attributes: { custom: hash, book_texture: { front_file_id: id } },
  })
})

test('packs explicit attribute links without treating arbitrary checksums as required files', async () => {
  const link = `$blob_${'a'.repeat(64)}`
  const tagLink = `$blob_${'b'.repeat(64)}`
  const checksum = 'c'.repeat(64)
  const texture = 'd'.repeat(64)
  const attributes = {
    custom: [{ links: [`/blobs/${link}`, link], checksum }],
    book_texture: JSON.stringify({
      version: 1, mode: 'no-spine', front_file_id: texture, back_file_id: null,
      image_width: 1, image_height: 2,
    }),
  }
  const root = make_item({ id: 1, title: 'links', attributes })
  const tag = {
    ...makeItemView(), ...tag_unused, role: 'tag', attributes: { reference_count: 0, attachment: tagLink },
  } as Tag
  const tree = await collect_export_tree(root, loader_for([root]), [tag])
  expect(tree.files.map(file => file.file_id)).toEqual([`$blob_${texture}`, link, tagLink])
  expect(fromAttributes(JSON.stringify(attributes).replaceAll('$', '\\u0024')))
    .toEqual(new Set([link.slice(6), checksum, texture]))
  const structure = build_repo_export_structure({
    root, items: tree.items, tags: [tag], exported_at: new Date().toISOString(),
  })
  expect(structure.items[0].attributes.custom).toEqual(attributes.custom)
  const archive_file_paths = new Set(tree.files.map(file => `file_pool/${file.file_id}`))
  expect(validate_repo_archive_structure(structure, { archive_file_paths }).unreferenced_file_paths).toEqual([])
  archive_file_paths.delete(`file_pool/${link}`)
  expect(() => validate_repo_archive_structure(structure, { archive_file_paths })).toThrow(/attributes/)
})

test('rejects invalid, duplicate and reserved identities across tags and contents', () => {
  const root = make_item({ id: 1, title: 'identity' })
  root.alias = 'book/one'
  const structure = build_repo_export_structure({
    root, items: [root], tags: [tag_a], exported_at: new Date().toISOString(),
  })
  const validate = () => validate_repo_archive_structure(parse_repo_archive_structure(structure), {
    archive_file_paths: new Set(),
  })
  structure.tags[0].alias = root.alias
  expect(validate).toThrow(/alias 重复/)
  structure.tags[0].alias = 'sys/document/root'
  expect(validate).toThrow(/sys\//)
  structure.tags[0].alias = null
  structure.tags[0].global_id = root.global_id.toUpperCase()
  expect(validate).toThrow(/global_id 重复/)
  structure.tags[0].global_id = 'not-a-uuid'
  expect(validate).toThrow(/global_id/)
})

test('resolves through the parent chain to the top-level ancestor', async () => {
  const items = make_tree()
  const load_items = loader_for(items)

  expect((await resolve_export_root(items[0], load_items)).id).toBe(1)
  expect((await resolve_export_root(items[2], load_items)).id).toBe(1)
  expect((await resolve_export_root(items[3], load_items)).id).toBe(1)
})

test('rejects a parent chain with a cycle', async () => {
  const first = make_item({ id: 1, title: 'A', parent_id: itemID(2) })
  const second = make_item({ id: 2, title: 'B', parent_id: itemID(1) })

  await expect(resolve_export_root(first, loader_for([first, second])))
    .rejects.toThrow('父链存在循环')
})

test('collects all tree nodes, including containers without files, and all file references', async () => {
  const items = make_tree()
  const tree = await collect_export_tree(items[0], loader_for(items))

  expect(tree.items.map(item => item.id)).toEqual([1, 2, 3, 4, 5])
  expect(tree.files.map(entry => entry.file_id)).toEqual([
    '20.jpg',
    '20.cover.avif',
    'bt-front.jpg',
    'bt-back.jpg',
    '22.jpg',
  ])
  expect(tree.files[0]).toMatchObject({
    file_id: '20.jpg',
    birth_time: 1577923200,
    mtime: 1709251200,
  })
})

test('builds a full v3 archive with portable identities, all tag source ids and ordered children', async () => {
  const items = make_tree()
  items[0].alias = 'library/root'
  items[4].alias = 'sys/repository/options'
  const tree = await collect_export_tree(items[0], loader_for(items))
  const structure = build_repo_export_structure({
    root: items[0],
    items: tree.items,
    tags: [tag_b, tag_a, tag_unused],
    exported_at: '2025-01-01T00:00:00.000Z',
  })

  expect(structure.format).toBe(REPO_EXPORT_FORMAT)
  expect(structure.version).toBe(3)
  expect(REPO_EXPORT_VERSION).toBe(3)
  expect(structure.exported_at).toBe('2025-01-01T00:00:00.000Z')
  expect(structure.root).toBe('item-1')
  expect(structure.items).toHaveLength(5)
  expect(structure.items[0]).toMatchObject({
    key: 'item-1',
    source_id: 1,
    ...identity(1, 'library/root'),
    role: 'entity',
    kind: 'manga',
    title: 'Root',
    attributes: { root_attr: true },
    children: ['item-2', 'item-3', 'item-5'],
    file: null,
    cover: null,
  })
  expect(structure.items[1]).toMatchObject({
    key: 'item-2',
    source_id: 2,
    role: 'image',
    kind: null,
    title: 'Page A',
    tags: ['type/manga'],
    children: [],
    file: 'file_pool/20.jpg',
    cover: 'file_pool/20.cover.avif',
    cover_width: 300,
    cover_height: 420,
    release_date: '2020-01-02T00:00:00.000Z',
  })
  expect(structure.items[2]).toMatchObject({
    key: 'item-3',
    source_id: 3,
    role: 'entity',
    kind: 'manga',
    title: 'Group',
    children: ['item-4'],
    file: null,
  })
  expect(structure.items[3]).toMatchObject({
    key: 'item-4',
    source_id: 4,
    role: 'image',
    kind: null,
    tags: ['content/a', 'type/manga'],
    file: 'file_pool/22.jpg',
    cover: null,
    cover_width: 0,
    cover_height: 0,
  })
  expect(structure.items[4]).toMatchObject({
    key: 'item-5',
    source_id: 5,
    ...identity(5),
    role: 'entity',
    kind: 'saved-query',
    title: 'No File',
    children: [],
    file: null,
  })
  expect(structure.tags).toEqual([
    { source_id: 7, ...identity(7, 'tags/manga'), name: 'type/manga', attributes: { color: 'red' } },
    { source_id: 9, ...identity(9), name: 'content/a', attributes: {} },
    { source_id: 11, ...identity(11), name: 'unused', attributes: {} },
  ])
  expect(structure.items[1]?.attributes).toEqual({
    book_texture: {
      version: 1,
      mode: 'no-spine',
      image_width: 100,
      image_height: 100,
      front_file_id: 'bt-front.jpg',
      back_file_id: 'bt-back.jpg',
    },
  })
})

test('rejects a cyclic Item tree and missing children', async () => {
  const cycle_root = make_item({ id: 1, title: 'Root', children: [itemID(2)] })
  const cycle_child = make_item({
    id: 2,
    title: 'Child',
    children: [itemID(1)],
    parent_id: itemID(1),
  })
  await expect(collect_export_tree(cycle_root, loader_for([cycle_root, cycle_child])))
    .rejects.toThrow('Item 树存在循环')

  const missing_root = make_item({ id: 1, title: 'Root', children: [itemID(99)] })
  await expect(collect_export_tree(missing_root, async () => []))
    .rejects.toThrow('找不到子Item(id=99)')
})

test('the emitted v3 archive passes the strict archive validator', async () => {
  const items = make_tree()
  const tree = await collect_export_tree(items[0], loader_for(items))
  const structure = build_repo_export_structure({
    root: items[0],
    items: tree.items,
    tags: [tag_b, tag_a, tag_unused],
    exported_at: '2025-01-01T00:00:00.000Z',
  })
  const archive_file_paths = new Set(
    tree.files.map(entry => `file_pool/${entry.file_id}`),
  )
  const validated = validate_repo_archive_structure(parse_repo_archive_structure(structure), { archive_file_paths })
  expect(validated.items.map(item => item.id)).toEqual([1, 2, 3, 4, 5])
  expect(validated.tags.map(tag => tag.source_id)).toEqual([7, 9, 11])
  expect(validated.unreferenced_file_paths).toEqual([])
})
