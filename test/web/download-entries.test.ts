import { itemID, parseRawItem } from '../../src/server/core/Item'
import type { Item, ItemID } from '../../src/server/core/Item'
import type { FileID } from '../../src/server/core/File'
import { collect_download_entries } from '../../src/web/views/Library/shared/download-entries'
import { initPlainRawItem } from '../server/common'

function make_item({
  id,
  title,
  original,
  release_date = '2024-01-01T00:00:00.000Z',
  create_date = '2024-02-01T00:00:00.000Z',
  update_date = '2024-03-01T00:00:00.000Z',
}: {
  id: number
  title: string
  original: null | FileID | ItemID[]
  release_date?: string | null
  create_date?: string
  update_date?: string
}): Item {
  return parseRawItem({
    ...initPlainRawItem(id),
    title,
    original: original as any,
    release_date,
    create_date,
    update_date,
  })
}

test('collects a single FileID using the item timestamps', async () => {
  const item = make_item({
    id: 1,
    title: 'Cover',
    original: '10.jpg' as FileID,
    release_date: '2024-01-01T00:00:00.000Z',
    update_date: '2024-04-01T00:00:00.000Z',
  })

  const entries = await collect_download_entries(item, async () => [])
  expect(entries).toEqual([{
    file_id: '10.jpg',
    title: 'Cover',
    birth_time: 1704067200,
    mtime: 1711929600,
  }])
})

test('collects child files in original order and recurses', async () => {
  const page_a = make_item({
    id: 2,
    title: 'Page A',
    original: '20.jpg' as FileID,
    update_date: '2024-05-01T00:00:00.000Z',
  })
  const page_b = make_item({
    id: 3,
    title: 'Page B',
    original: '21.png' as FileID,
    release_date: null,
    update_date: '2024-05-02T00:00:00.000Z',
  })
  const nested_page = make_item({
    id: 4,
    title: 'Nested',
    original: '22.jpg' as FileID,
  })
  const parent = make_item({
    id: 1,
    title: 'Book',
    original: [itemID(2), itemID(3), itemID(4)],
  })
  const nested = make_item({
    id: 5,
    title: 'Nested Group',
    original: [itemID(4)],
  })

  const table = new Map<ItemID, Item>([
    [page_a.id, page_a],
    [page_b.id, page_b],
    [nested_page.id, nested_page],
    [nested.id, nested],
  ])
  const load_items = async (ids: ItemID[]) => ids.map(id => table.get(id) as Item)

  // Reuse the nested group as an extra child to verify recursion.
  const root = make_item({
    id: 10,
    title: 'Root',
    original: [itemID(2), itemID(5)],
  })

  const entries = await collect_download_entries(root, load_items)
  expect(entries.map(entry => entry.file_id)).toEqual([
    '20.jpg',
    '22.jpg',
  ])
  expect(entries.map(entry => entry.title)).toEqual([
    'Page A',
    'Nested',
  ])
})

test('skips child items without files and protects cycles', async () => {
  const child = make_item({
    id: 2,
    title: 'No File',
    original: null,
  })
  const cycle = make_item({
    id: 3,
    title: 'Cycle',
    original: [itemID(3)],
  })
  const root = make_item({
    id: 1,
    title: 'Root',
    original: [itemID(2), itemID(3)],
  })
  const table = new Map<ItemID, Item>([
    [child.id, child],
    [cycle.id, cycle],
  ])

  const entries = await collect_download_entries(
    root,
    async ids => ids.map(id => table.get(id) as Item),
  )
  expect(entries).toEqual([])
})
