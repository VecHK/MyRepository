import { describe, expect, test, vi } from 'vitest'
import { itemID, type Item, type ItemID } from '../../src/shared/item'
import { tagID, type Tag, type TagID } from '../../src/shared/tag'
import {
  collect_tag_reference_ids_from_attributes,
  rewrite_tag_ids_in_attributes,
} from '../../src/server/tag-id-rewrite'
import {
  DEFAULT_DOCUMENT_EDITOR_OPTIONS,
  DEFAULT_SIDEBAR_OPTIONS,
  DOCUMENT_FONT_SIZE_TICKS,
  LEGACY_REPOSITORY_QUERY_TAG_NAME,
  QUERY_VIEW_VIEW_MODE_ATTRIBUTE,
  REPOSITORY_OPTIONS_ITEM_KIND,
  REPOSITORY_OPTIONS_TAG_NAME,
  REPOSITORY_OPTIONS_VERSION,
  allocateNextQueryViewId,
  getNextQueryViewIndex,
  loadOrMigrateRepositoryOptions,
  parseDocumentFontSize,
  parseQueryView,
  parseRepositoryOptionsAttributes,
  reorderQueryViews,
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

test('validates document editor font size ticks (10, 12, 16, 20, 24)', () => {
  expect(DOCUMENT_FONT_SIZE_TICKS).toEqual([10, 12, 16, 20, 24])
  for (const tick of DOCUMENT_FONT_SIZE_TICKS) {
    expect(parseDocumentFontSize(tick)).toBe(tick)
  }
  expect(parseDocumentFontSize(14)).toBe(16)
  expect(parseDocumentFontSize('20')).toBe(16)
  expect(parseDocumentFontSize(null)).toBe(16)
})

test('serializes and parses consolidated sys/repository_options attributes including all sidebar preferences and document font size', () => {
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
      document_expanded_ids: [itemID(8), itemID(3), itemID(8)],
      content_policy: 'sfw',
    },
    document_editor: {
      font_size: 20,
    },
  })

  expect(serialized).toMatchObject({
    version: REPOSITORY_OPTIONS_VERSION,
    sidebar: {
      query_views_collapsed: true,
      documents_collapsed: false,
      document_expanded_ids: [8, 3],
      content_policy: 'sfw',
    },
    document_editor: {
      font_size: 20,
    },
  })

  const parsed = parseRepositoryOptionsAttributes(serialized)
  expect(parsed).toEqual({
    blob_gc: { auto_cleanup_days: null, policy_changed_at: null },
    views: [views[1], views[0]],
    sidebar: {
      query_views_collapsed: true,
      documents_collapsed: false,
      document_expanded_ids: [8, 3],
      content_policy: 'sfw',
    },
    document_editor: {
      font_size: 20,
    },
  })
})

test('dragging queries reindexes the displayed order and persists IDs, filters and view modes', () => {
  const views: QueryView[] = [
    { id: itemID(9), name: 'A', index: 7, listing, view_mode: 'list' },
    { id: itemID(5), name: 'B', index: 2, listing, view_mode: 'grid' },
    { id: itemID(3), name: 'C', index: 2, listing: { ...listing, desc: false }, view_mode: 'coverflow' },
  ]
  const moved = reorderQueryViews(views, itemID(3), itemID(9))
  expect(moved.map(view => [view.id, view.index])).toEqual([[5, 0], [9, 1], [3, 2]])
  expect(views.map(view => view.index)).toEqual([7, 2, 2])
  expect(getNextQueryViewIndex(moved)).toBe(3)
  const saved = serializeRepositoryOptionsAttributes({
    views: moved, sidebar: DEFAULT_SIDEBAR_OPTIONS, document_editor: DEFAULT_DOCUMENT_EDITOR_OPTIONS,
  })
  expect(parseRepositoryOptionsAttributes(saved)?.views).toEqual(moved)
  expect(reorderQueryViews(moved, itemID(3), itemID(5)).map(view => view.id)).toEqual([3, 5, 9])
  expect(reorderQueryViews(moved, itemID(3), itemID(3))).toBe(moved)
  expect(reorderQueryViews(moved, itemID(5), itemID(99))).toBe(moved)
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
      document_expanded_ids: [itemID(4)],
      content_policy: 'nsfw',
    },
    document_editor: {
      font_size: 24,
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
    document_expanded_ids: [4],
    content_policy: 'nsfw',
  })
  expect(parsed?.document_editor).toEqual({
    font_size: 24,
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
      getItemByAlias: vi.fn(async () => null),
      ensureOptionsAlias: vi.fn(async () => undefined),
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
    expect(client.getItemByAlias).toHaveBeenCalledWith('sys/repository/options')
    expect(client.ensureOptionsAlias).toHaveBeenCalledWith(100)
    expect(client.getOrCreateTag).toHaveBeenCalledWith(REPOSITORY_OPTIONS_TAG_NAME)
    expect(createOptionsItem).toHaveBeenCalledOnce()
    expect(loaded.options_item_id).toBe(100)
    expect(loaded.data.sidebar).toEqual(DEFAULT_SIDEBAR_OPTIONS)
    expect(loaded.data.document_editor).toEqual(DEFAULT_DOCUMENT_EDITOR_OPTIONS)
    expect(loaded.data.views).toEqual([{
      id: 1,
      name: '默认',
      index: 0,
      listing,
      view_mode: 'grid',
    }])
  })

  test('lazily upgrades legacy sys/repository_query tag, merges saved-query items, and seeds legacy sidebar preferences', async () => {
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
      getItemByAlias: vi.fn(async () => null),
      ensureOptionsAlias: vi.fn(async () => undefined),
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

    const loaded = await loadOrMigrateRepositoryOptions(client, listing, {
      content_policy: 'sfw',
      document_expanded_ids: [itemID(3), itemID(9)],
    })

    expect(updateTagTitle).toHaveBeenCalledWith(8, REPOSITORY_OPTIONS_TAG_NAME)
    expect(createOptionsItem).toHaveBeenCalledOnce()
    expect(deleteItem.mock.calls.map(call => call[0])).toEqual([21, 15])
    expect(loaded.options_item_id).toBe(99)
    expect(loaded.data.views.map(v => ({ id: v.id, name: v.name, view_mode: v.view_mode }))).toEqual([
      { id: 15, name: '默认', view_mode: 'grid' },
      { id: 21, name: '收藏', view_mode: 'coverflow' },
    ])
    expect(loaded.data.sidebar).toEqual({
      query_views_collapsed: false,
      documents_collapsed: false,
      document_expanded_ids: [3, 9],
      content_policy: 'sfw',
    })
    expect(loaded.data.document_editor).toEqual({
      font_size: 16,
    })
  })

  test('upgrades v1 singleton attributes in place with seeded sidebar preferences and skips writes once at v2', async () => {
    const optionsTag = makeTag(30, REPOSITORY_OPTIONS_TAG_NAME)
    const v1Singleton = makeItemView({
      id: itemID(100),
      kind: REPOSITORY_OPTIONS_ITEM_KIND,
      title: 'repository_options',
      tags: [optionsTag.id],
      attributes: {
        version: 1,
        queries: [{
          id: 15,
          name: '默认',
          index: 0,
          listing: serializeListingAttribute(listing),
          view_mode: 'grid',
        }],
        sidebar: {
          query_views_collapsed: true,
          documents_collapsed: false,
        },
      },
    })

    const updateItemAttributes = vi.fn(async (_id: ItemID, attrs: Item['attributes']) => {
      v1Singleton.attributes = attrs
    })

    const client: RepositoryOptionsClient = {
      getItemByAlias: vi.fn(async () => v1Singleton.alias ? v1Singleton : null),
      ensureOptionsAlias: vi.fn(async () => { v1Singleton.alias = 'sys/repository/options' }),
      getTagByName: vi.fn(async name => (
        name === REPOSITORY_OPTIONS_TAG_NAME ? optionsTag : null
      )),
      getOrCreateTag: vi.fn(async () => optionsTag),
      updateTagTitle: vi.fn(async () => undefined),
      deleteTag: vi.fn(async () => undefined),
      listItemsByTag: vi.fn(async () => [v1Singleton]),
      createOptionsItem: vi.fn(async () => v1Singleton),
      updateItemAttributes,
      deleteItem: vi.fn(async () => undefined),
    }

    const upgraded = await loadOrMigrateRepositoryOptions(client, listing, {
      content_policy: 'nsfw',
      document_expanded_ids: [itemID(6)],
    })
    expect(updateItemAttributes).toHaveBeenCalledOnce()
    expect(upgraded.data.sidebar).toEqual({
      query_views_collapsed: true,
      documents_collapsed: false,
      document_expanded_ids: [6],
      content_policy: 'nsfw',
    })
    expect(upgraded.data.document_editor).toEqual({ font_size: 16 })

    // Once bound, the singleton is loaded without any tag or listing queries.
    vi.mocked(client.getTagByName).mockClear()
    vi.mocked(client.listItemsByTag).mockClear()
    const reloaded = await loadOrMigrateRepositoryOptions(client, listing)
    expect(client.getTagByName).not.toHaveBeenCalled()
    expect(client.listItemsByTag).not.toHaveBeenCalled()
    expect(client.ensureOptionsAlias).toHaveBeenCalledOnce()
    expect(updateItemAttributes).toHaveBeenCalledOnce()
    expect(reloaded.data).toEqual(upgraded.data)
  })
})
