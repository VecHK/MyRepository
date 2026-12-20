import type { FileID } from '../../src/server/core/File'
import {
  itemID,
  parseRawItem,
  type Item,
  type ItemID,
  type Item_raw,
} from '../../src/server/core/Item'
import { tagID, type Tag } from '../../src/server/core/Tag'
import {
  REPO_EXPORT_FORMAT,
  REPO_EXPORT_VERSION,
} from '../../src/shared/repo-export'
import {
  build_repo_export_structure,
  collect_export_tree,
  resolve_export_root,
} from '../../src/web/views/Library/shared/repo-export'
import { initPlainRawItem } from '../server/common'

function make_item({
  id,
  title,
  original = null,
  parent = null,
  cover = null,
  tags = [],
  attributes = {},
  release_date = '2024-01-01T00:00:00.000Z',
  create_date = '2024-02-01T00:00:00.000Z',
  update_date = '2024-03-01T00:00:00.000Z',
}: {
  id: number
  title: string
  original?: null | FileID | ItemID[]
  parent?: null | ItemID
  cover?: null | FileID
  tags?: number[]
  attributes?: Record<string, unknown>
  release_date?: string | null
  create_date?: string
  update_date?: string
}): Item {
  return parseRawItem({
    ...initPlainRawItem(id),
    title,
    original: original as Item_raw['original'],
    parent: parent as Item_raw['parent'],
    cover: cover as Item_raw['cover'],
    tags: tags as Item_raw['tags'],
    attributes: attributes as Item_raw['attributes'],
    release_date,
    create_date,
    update_date,
  })
}

const tag_a: Tag = {
  id: tagID(7),
  name: 'type/manga',
  attributes: { color: 'red' },
}
const tag_b: Tag = {
  id: tagID(9),
  name: 'content/a',
  attributes: {},
}

function make_tree(): Item[] {
  return [
    make_item({
      id: 1,
      title: 'Root',
      original: [itemID(2), itemID(3), itemID(5)],
      attributes: { root_attr: true },
    }),
    make_item({
      id: 2,
      title: 'Page A',
      original: '20.jpg' as FileID,
      parent: itemID(1),
      cover: '20.cover.avif' as FileID,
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
      original: [itemID(4)],
      parent: itemID(1),
    }),
    make_item({
      id: 4,
      title: 'Nested',
      original: '22.jpg' as FileID,
      parent: itemID(3),
      tags: [tag_b.id, tag_a.id],
    }),
    make_item({
      id: 5,
      title: 'No File',
      parent: itemID(1),
    }),
  ]
}

function loader_for(items: Item[]) {
  const by_id = new Map(items.map(item => [item.id, item]))
  return async (ids: ItemID[]) => ids.map(id => by_id.get(id) as Item)
}

test('resolves through the parent chain to the top-level ancestor', async () => {
  const items = make_tree()
  const load_items = loader_for(items)

  expect((await resolve_export_root(items[0], load_items)).id).toBe(1)
  expect((await resolve_export_root(items[2], load_items)).id).toBe(1)
  expect((await resolve_export_root(items[3], load_items)).id).toBe(1)
})

test('rejects a parent chain with a cycle', async () => {
  const first = make_item({ id: 1, title: 'A', parent: itemID(2) })
  const second = make_item({ id: 2, title: 'B', parent: itemID(1) })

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

test('builds a full repo-export structure with tag names, attributes and ordered children', async () => {
  const items = make_tree()
  const tree = await collect_export_tree(items[0], loader_for(items))
  const structure = build_repo_export_structure({
    root: items[0],
    items: tree.items,
    tags: [tag_b, tag_a],
    exported_at: '2025-01-01T00:00:00.000Z',
  })

  expect(structure.format).toBe(REPO_EXPORT_FORMAT)
  expect(structure.version).toBe(REPO_EXPORT_VERSION)
  expect(structure.exported_at).toBe('2025-01-01T00:00:00.000Z')
  expect(structure.root).toBe('item-1')
  expect(structure.items).toHaveLength(5)
  expect(structure.items[0]).toMatchObject({
    key: 'item-1',
    source_id: 1,
    title: 'Root',
    attributes: { root_attr: true },
    children: ['item-2', 'item-3', 'item-5'],
    file: null,
  })
  expect(structure.items[1]).toMatchObject({
    key: 'item-2',
    source_id: 2,
    title: 'Page A',
    tags: ['type/manga'],
    children: [],
    file: 'file_pool/20.jpg',
    cover: 'file_pool/20.cover.avif',
    cover_width: 0,
    cover_height: 0,
    release_date: '2020-01-02T00:00:00.000Z',
  })
  expect(structure.items[2]).toMatchObject({
    key: 'item-3',
    source_id: 3,
    title: 'Group',
    children: ['item-4'],
    file: null,
  })
  expect(structure.items[3]).toMatchObject({
    key: 'item-4',
    source_id: 4,
    tags: ['content/a', 'type/manga'],
    file: 'file_pool/22.jpg',
  })
  expect(structure.items[4]).toMatchObject({
    key: 'item-5',
    source_id: 5,
    title: 'No File',
    children: [],
    file: null,
  })
  expect(structure.tags).toEqual([
    { name: 'content/a', attributes: {} },
    { name: 'type/manga', attributes: { color: 'red' } },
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
  const cycle_root = make_item({ id: 1, title: 'Root', original: [itemID(2)] })
  const cycle_child = make_item({
    id: 2,
    title: 'Child',
    original: [itemID(1)],
    parent: itemID(1),
  })
  await expect(collect_export_tree(cycle_root, loader_for([cycle_root, cycle_child])))
    .rejects.toThrow('Item 树存在循环')

  const missing_root = make_item({ id: 1, title: 'Root', original: [itemID(99)] })
  await expect(collect_export_tree(missing_root, async () => []))
    .rejects.toThrow('找不到子Item(id=99)')
})
