import {
  itemID,
  tagID,
  type Item,
  type Item_raw,
} from '../../src/shared/item'
import {
  parseActionResponse,
  type Serialized,
} from '../../src/web/api/action-response'
import { makeRawItemView } from './item-view-fixtures'

function raw_item(overrides: Partial<Item_raw> = {}): Item_raw {
  return {
    ...makeRawItemView({ id: itemID(1) }),
    ...overrides,
  }
}

test('request boundary revives Item date strings into Date objects', () => {
  const raw = raw_item({
    release_date: '2026-12-12T03:00:00.000Z',
    create_date: '2026-12-10T01:00:00.000Z',
    update_date: '2026-12-11T02:00:00.000Z',
  }) as Serialized<Item>
  const [item] = parseActionResponse<Item[]>([raw])

  expect(item.create_date).toBeInstanceOf(Date)
  expect(item.update_date).toBeInstanceOf(Date)
  expect(item.release_date).toBeInstanceOf(Date)
  expect(item.create_date.toISOString()).toBe('2026-12-10T01:00:00.000Z')
  expect(item.release_date?.toISOString()).toBe('2026-12-12T03:00:00.000Z')
  expect(item.children).toEqual([])
  expect(item.cover).toBeNull()
  expect(item.blob).toBeNull()
})

test('items nested in a response wrapper are revived as well', () => {
  const raw = raw_item() as Serialized<Item>
  const response = parseActionResponse<{ items: Item[]; has_more: boolean }>({
    items: [raw],
    has_more: true,
  })

  expect(response.items[0].create_date).toBeInstanceOf(Date)
  expect(response.has_more).toBe(true)
})

test('a date-like value inside user attributes is not treated as an Item date', () => {
  const raw = raw_item({
    attributes: {
      create_date: 'plain attribute',
      fake_item: {
        id: 1,
        role: 'entity',
        kind: 'manga',
        title: 'just user data',
        create_date: '2026-01-01T00:00:00.000Z',
        update_date: '2026-01-01T00:00:00.000Z',
        release_date: null,
        tags: [],
        attributes: {},
        children: [],
        parent_id: null,
        order_index: null,
        blob_id: null,
        cover: null,
        blob: null,
      },
    },
  })
  const response = parseActionResponse<{
    id: ReturnType<typeof tagID>
    name: string
    attributes: Record<string, unknown>
  }>({
    id: tagID(2),
    name: 'test-tag',
    attributes: raw.attributes,
  })

  expect(response.attributes.create_date).toBe('plain attribute')
  expect((response.attributes.fake_item as Record<string, unknown>).create_date)
    .toBe('2026-01-01T00:00:00.000Z')
})


test('TagItemView (role=tag, no tags field) dates are revived too', () => {
  const raw_tag = {
    id: 77,
    role: 'tag',
    kind: null,
    title: 'type/manga',
    attributes: { reference_count: 3 },
    parent_id: null,
    order_index: null,
    blob_id: null,
    release_date: null,
    create_date: '2026-12-10T01:00:00.000Z',
    update_date: '2026-12-11T02:00:00.000Z',
    children: [],
    blob: null,
    cover: null,
  } as Serialized<Item>

  const [tag] = parseActionResponse<Item[]>([raw_tag])
  expect(tag.role).toBe('tag')
  expect(tag.create_date).toBeInstanceOf(Date)
  expect(tag.update_date).toBeInstanceOf(Date)
  expect('tags' in tag).toBe(false)
})

test('responses without Item values are left unchanged', () => {
  const response = parseActionResponse<{ message: 'done' }>({ message: 'done' })
  expect(response).toEqual({ message: 'done' })
  expect(parseActionResponse<null>(null)).toBeNull()
  expect(parseActionResponse<number[]>([1, 2, 3])).toEqual([1, 2, 3])
})
