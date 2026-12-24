import { describe, expect, test, vi } from 'vitest'
import { itemID, type Item, type ItemID } from '../../src/shared/item'
import { tagID, type Tag, type TagID } from '../../src/shared/tag'
import {
  collect_tag_reference_ids_from_attributes,
  rewrite_tag_ids_in_attributes,
} from '../../src/server/tag-id-rewrite'
import {
  DEFAULT_SIDEBAR_COLLAPSE_OPTIONS,
  LEGACY_REPOSITORY_QUERY_TAG_NAME,
  QUERY_VIEW_VIEW_MODE_ATTRIBUTE,
  REPOSITORY_OPTIONS_ITEM_KIND,
  REPOSITORY_OPTIONS_TAG_NAME,
  REPOSITORY_OPTIONS_VERSION,
  allocateNextQueryViewId,
  getNextQueryViewIndex,
  loadOrMigrateRepositoryOptions,
  parseQueryView,
  parseRepositoryOptionsAttributes,
  serializeRepositoryOptionsAttributes,
  sortQueryViews,
  type QueryView,
  type RepositoryOptionsClient,
} from '../../src/web/views/QueryViews/query-view-data'
import { serializeListingAttribute } from '../../src/web/views/ListingBar/listing-data'
import {
  ITEM_VIEW_CREATE_DATE,
  ITEM_VIEW_UPDATE_DATE,
  makeItemView,
} from './item-view-fixtures'

const listing = {
  desc: true,
  sort_by: 'id' as const,
  value_table: {},
  client_filter_rules: [],
}

function makeTag(id: number, title: string): Tag {
  return {
    id: tagID(id),
    role: 'tag',
    kind: null,
    title,
    attributes: { reference_count: 0 },
    parent_id: null,
    order_index: null,
    blob_id: null,
    release_date: null,
    create_date: new Date(ITEM_VIEW_CREATE_DATE),
    update_date: new Date(ITEM_VIEW_UPDATE_DATE),
    children: [],
    blob: null,
    cover: null,
  }
}

test('parses legacy saved-query items with optional view mode', () => {
  const item = makeItemView({
    id: itemID(7),
    kind: 'saved-query',
    title: 'Reading',
    tags: [tagID(3)],
    attributes: {
      listing: serializeListingAttribute(listing),
      index: 2,
      [QUERY_VIEW_VIEW_MODE_ATTRIBUTE]: 'coverflow',
    },
  })

  expect(parseQueryView(item)).toEqual({
    id: 7,
    name: 'Reading',
    index: 2,
    listing,
    view_mode: 'coverflow',
  })

  expect(parseQueryView({
    ...item,
    attributes: { listing: item.attributes.listing, index: 2 },
  }).view_mode).toBeNull()
})

test('serializes and parses consolidated sys/repository_options attributes including sidebar collapse state', () => {
  const views: QueryView[] = [
    {
      id: itemID(12),
      name: '未读漫画',
      index: 2,
      listing,
      view_mode: 'list',
    },
    {
      id: itemID(5),
      name: '默认',
      index: 0,
      listing,
      view_mode: 'grid',
    },
  ]
  const serialized = serializeRepositoryOptionsAttributes({
    views,
    sidebar: {
      query_views_collapsed: true,
      documents_collapsed: false,
    },
  })

  expect(serialized).toMatchObject({
    version: REPOSITORY_OPTIONS_VERSION,
    sidebar: {
      query_views_collapsed: true,
      documents_collapsed: false,
    },
  })

  const parsed = parseRepositoryOptionsAttributes(serialized)
  expect(parsed).toEqual({
    views: [views[1], views[0]],
    sidebar: {
      query_views_collapsed: true,
      documents_collapsed: false,
    },
  })
})

test('sorts query views and allocates monotonic next index and query ID', () => {
  const views = [
    { id: itemID(9), index: 2 },
    { id: itemID(2), index: 1 },
    { id: itemID(3), index: 1 },
  ] as QueryView[]

  expect(sortQueryViews(views).map(view => view.id)).toEqual([2, 3, 9])
  expect(getNextQueryViewIndex([])).toBe(0)
  expect(getNextQueryViewIndex(views)).toBe(3)
  expect(allocateNextQueryViewId([])).toBe(1)
  expect(allocateNextQueryViewId(views)).toBe(10)
})

test('rewrites and collects TagIDs inside consolidated repository-options queries[*].listing', () => {
  const listingWithTags = serializeListingAttribute({
    desc: true,
    sort_by: 'id',
    value_table: {
      1: {
        input: [{ value: tagID(10), label: 'type/manga', color: '#fff' }],
        logic: 'and',
        invert: false,
      },
    },
    client_filter_rules: [],
  })
  const attrs = serializeRepositoryOptionsAttributes({
    views: [{
      id: itemID(7),
      name: 'Manga',
      index: 0,
      listing: JSON.parse(listingWithTags),
      view_mode: 'grid',
    }],
    sidebar: {
      query_views_collapsed: false,
      documents_collapsed: true,
    },
  })

  expect([...collect_tag_reference_ids_from_attributes(attrs)]).toEqual([10])
  const rewritten = rewrite_tag_ids_in_attributes(attrs, new Map([[10, 42]]))
  const parsed = parseRepositoryOptionsAttributes(rewritten)
  expect(parsed?.views[0]?.listing.value_table[1]).toMatchObject({
    input: [{ value: 42, label: 'type/manga' }],
  })
  expect(parsed?.sidebar).toEqual({
    query_views_collapsed: false,
    documents_collapsed: true,
  })
})

describe('loadOrMigrateRepositoryOptions', () => {
  test('creates sys/repository_options tag and singleton item on a fresh repository', async () => {
    const createOptionsItem = vi.fn(async (tag_id: TagID, attributes: Item['attributes']) => (
      makeItemView({
        id: itemID(100),
        kind: REPOSITORY_OPTIONS_ITEM_KIND,
        title: 'repository_options',
        tags: [tag_id],
        attributes,
      })
    ))
    const client: RepositoryOptionsClient = {
      getTagByName: vi.fn(async () => null),
      getOrCreateTag: vi.fn(async name => makeTag(50, name)),
      updateTagTitle: vi.fn(async () => undefined),
      deleteTag: vi.fn(async () => undefined),
      listItemsByTag: vi.fn(async () => []),
      createOptionsItem,
      updateItemAttributes: vi.fn(async () => undefined),
      deleteItem: vi.fn(async () => undefined),
    }

    const loaded = await loadOrMigrateRepositoryOptions(client, listing)
    expect(client.getOrCreateTag).toHaveBeenCalledWith(REPOSITORY_OPTIONS_TAG_NAME)
    expect(createOptionsItem).toHaveBeenCalledOnce()
    expect(loaded.options_item_id).toBe(100)
    expect(loaded.data.sidebar).toEqual(DEFAULT_SIDEBAR_COLLAPSE_OPTIONS)
    expect(loaded.data.views).toEqual([{
      id: 1,
      name: '默认',
      index: 0,
      listing,
      view_mode: 'grid',
    }])
  })

  test('lazily upgrades legacy sys/repository_query tag and merges old saved-query items into one singleton', async () => {
    const legacyTag = makeTag(8, LEGACY_REPOSITORY_QUERY_TAG_NAME)
    const legacyItems = [
      makeItemView({
        id: itemID(21),
        kind: 'saved-query',
        title: '收藏',
        tags: [legacyTag.id],
        attributes: {
          listing: serializeListingAttribute(listing),
          index: 1,
          view_mode: 'coverflow',
        },
      }),
      makeItemView({
        id: itemID(15),
        kind: 'saved-query',
        title: '默认',
        tags: [legacyTag.id],
        attributes: {
          listing: serializeListingAttribute(listing),
          index: 0,
          view_mode: 'grid',
        },
      }),
    ]

    const updateTagTitle = vi.fn(async () => undefined)
    const deleteItem = vi.fn(async (_id: ItemID) => undefined)
    const createOptionsItem = vi.fn(async (tag_id: TagID, attributes: Item['attributes']) => (
      makeItemView({
        id: itemID(99),
        kind: REPOSITORY_OPTIONS_ITEM_KIND,
        title: 'repository_options',
        tags: [tag_id],
        attributes,
      })
    ))

    const client: RepositoryOptionsClient = {
      getTagByName: vi.fn(async name => (
        name === LEGACY_REPOSITORY_QUERY_TAG_NAME ? legacyTag : null
      )),
      getOrCreateTag: vi.fn(async name => makeTag(8, name)),
      updateTagTitle,
      deleteTag: vi.fn(async () => undefined),
      listItemsByTag: vi.fn(async () => legacyItems),
      createOptionsItem,
      updateItemAttributes: vi.fn(async () => undefined),
      deleteItem,
    }

    const loaded = await loadOrMigrateRepositoryOptions(client, listing)

    expect(updateTagTitle).toHaveBeenCalledWith(8, REPOSITORY_OPTIONS_TAG_NAME)
    expect(createOptionsItem).toHaveBeenCalledOnce()
    expect(deleteItem.mock.calls.map(call => call[0])).toEqual([21, 15])
    expect(loaded.options_item_id).toBe(99)
    // Preserves legacy query IDs so existing /query/15 and /query/21 URLs stay valid!
    expect(loaded.data.views.map(v => ({ id: v.id, name: v.name, view_mode: v.view_mode }))).toEqual([
      { id: 15, name: '默认', view_mode: 'grid' },
      { id: 21, name: '收藏', view_mode: 'coverflow' },
    ])
    expect(loaded.data.sidebar).toEqual({
      query_views_collapsed: false,
      documents_collapsed: false,
    })
  })

  test('merges leftover legacy tag/items into existing singleton while keeping sidebar state and deleting legacy tag', async () => {
    const optionsTag = makeTag(30, REPOSITORY_OPTIONS_TAG_NAME)
    const legacyTag = makeTag(8, LEGACY_REPOSITORY_QUERY_TAG_NAME)
    const existingSingleton = makeItemView({
      id: itemID(100),
      kind: REPOSITORY_OPTIONS_ITEM_KIND,
      title: 'repository_options',
      tags: [optionsTag.id],
      attributes: serializeRepositoryOptionsAttributes({
        views: [{
          id: itemID(15),
          name: '默认（新）',
          index: 0,
          listing,
          view_mode: 'list',
        }],
        sidebar: {
          query_views_collapsed: false,
          documents_collapsed: true,
        },
      }),
    })
    const leftoverLegacy = makeItemView({
      id: itemID(22),
      kind: 'saved-query',
      title: '旧残留查询',
      tags: [legacyTag.id],
      attributes: {
        listing: serializeListingAttribute(listing),
        index: 2,
      },
    })

    const updateItemAttributes = vi.fn(async () => undefined)
    const deleteItem = vi.fn(async () => undefined)
    const deleteTag = vi.fn(async () => undefined)

    const client: RepositoryOptionsClient = {
      getTagByName: vi.fn(async name => {
        if (name === REPOSITORY_OPTIONS_TAG_NAME) return optionsTag
        if (name === LEGACY_REPOSITORY_QUERY_TAG_NAME) return legacyTag
        return null
      }),
      getOrCreateTag: vi.fn(async () => optionsTag),
      updateTagTitle: vi.fn(async () => undefined),
      deleteTag,
      listItemsByTag: vi.fn(async tag_id => (
        tag_id === optionsTag.id ? [existingSingleton] : [leftoverLegacy]
      )),
      createOptionsItem: vi.fn(async () => existingSingleton),
      updateItemAttributes,
      deleteItem,
    }

    const loaded = await loadOrMigrateRepositoryOptions(client, listing)
    expect(updateItemAttributes).toHaveBeenCalledOnce()
    expect(deleteItem).toHaveBeenCalledWith(22)
    expect(deleteTag).toHaveBeenCalledWith(8)
    expect(loaded.options_item_id).toBe(100)
    expect(loaded.data.sidebar).toEqual({
      query_views_collapsed: false,
      documents_collapsed: true,
    })
    expect(loaded.data.views.map(v => v.id)).toEqual([15, 22])
  })
})
