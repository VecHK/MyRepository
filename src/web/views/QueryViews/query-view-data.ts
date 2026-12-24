import type { Attributes } from '../../../shared/attributes'
import { itemID, type Item, type ItemID } from '../../../shared/item'
import type { Tag, TagID } from '../../../shared/tag'
import type { LibraryViewId } from '../Library/display'
import {
  parseListingAttribute,
  serializeListingAttribute,
  type ListingData,
} from '../ListingBar/listing-data'

export const REPOSITORY_OPTIONS_TAG_NAME = 'sys/repository_options'
export const LEGACY_REPOSITORY_QUERY_TAG_NAME = 'sys/repository_query'
/** Alias kept for callers importing the canonical options tag constant. */
export const QUERY_VIEW_TAG_NAME = REPOSITORY_OPTIONS_TAG_NAME

export const REPOSITORY_OPTIONS_ITEM_KIND = 'repository-options'
export const REPOSITORY_OPTIONS_ITEM_TITLE = 'repository_options'
export const REPOSITORY_OPTIONS_VERSION = 1 as const
export const QUERY_VIEW_VIEW_MODE_ATTRIBUTE = 'view_mode'
const DEFAULT_QUERY_VIEW_MODE: LibraryViewId = 'grid'

export type SidebarCollapseOptions = {
  query_views_collapsed: boolean
  documents_collapsed: boolean
}

export const DEFAULT_SIDEBAR_COLLAPSE_OPTIONS: SidebarCollapseOptions = {
  query_views_collapsed: false,
  documents_collapsed: false,
}

export type QueryView = {
  id: ItemID
  name: string
  index: number
  listing: ListingData
  view_mode: LibraryViewId | null
}

export type StoredQueryViewEntry = {
  id: number
  name: string
  index: number
  listing: string
  view_mode: string | null
}

export type RepositoryOptionsData = {
  views: QueryView[]
  sidebar: SidebarCollapseOptions
}

export type RepositoryOptionsClient = {
  getTagByName: (name: string) => Promise<Tag | null>
  getOrCreateTag: (name: string) => Promise<Tag>
  updateTagTitle: (id: TagID, title: string) => Promise<void>
  deleteTag: (id: TagID) => Promise<void>
  listItemsByTag: (tag_id: TagID) => Promise<Item[]>
  createOptionsItem: (tag_id: TagID, attributes: Attributes) => Promise<Item>
  updateItemAttributes: (item_id: ItemID, attributes: Attributes) => Promise<void>
  deleteItem: (item_id: ItemID) => Promise<void>
}

export type LoadedRepositoryOptions = {
  options_item_id: ItemID
  data: RepositoryOptionsData
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseQueryViewViewMode(
  attributes: Record<string, unknown>,
): LibraryViewId | null {
  const raw_view_mode = attributes[QUERY_VIEW_VIEW_MODE_ATTRIBUTE]
  return typeof raw_view_mode === 'string' && raw_view_mode.length > 0
    ? raw_view_mode as LibraryViewId
    : null
}

/** Parses a legacy `kind='saved-query'` Item into a QueryView. */
export function parseQueryView(item: Item): QueryView {
  const raw_index = item.attributes.index
  const index = (
    typeof raw_index === 'number' &&
    Number.isSafeInteger(raw_index)
  ) ? raw_index : Number(item.id)

  return {
    id: item.id,
    name: item.title,
    index,
    listing: parseListingAttribute(item.attributes.listing),
    view_mode: parseQueryViewViewMode(item.attributes),
  }
}

export function parseSidebarCollapseOptions(
  raw: unknown,
): SidebarCollapseOptions {
  if (!isRecord(raw)) {
    return { ...DEFAULT_SIDEBAR_COLLAPSE_OPTIONS }
  }
  return {
    query_views_collapsed: raw.query_views_collapsed === true,
    documents_collapsed: raw.documents_collapsed === true,
  }
}

function parseStoredQueryEntry(raw: unknown, fallback_index: number): QueryView | null {
  if (!isRecord(raw)) {
    return null
  }
  const raw_id = raw.id
  if (
    typeof raw_id !== 'number'
    || !Number.isSafeInteger(raw_id)
    || raw_id <= 0
  ) {
    return null
  }
  const name = typeof raw.name === 'string' && raw.name.trim().length > 0
    ? raw.name
    : '未命名查询'
  const index = (
    typeof raw.index === 'number' &&
    Number.isSafeInteger(raw.index)
  ) ? raw.index : fallback_index
  const view_mode = typeof raw.view_mode === 'string' && raw.view_mode.length > 0
    ? raw.view_mode as LibraryViewId
    : null

  return {
    id: itemID(raw_id),
    name,
    index,
    listing: parseListingAttribute(raw.listing),
    view_mode,
  }
}

export function isRepositoryOptionsItem(item: Item): boolean {
  return (
    item.role === 'entity'
    && (
      item.kind === REPOSITORY_OPTIONS_ITEM_KIND
      || Array.isArray(item.attributes.queries)
    )
  )
}

export function parseRepositoryOptionsAttributes(
  attributes: Item['attributes'],
): RepositoryOptionsData | null {
  if (!Array.isArray(attributes.queries)) {
    return null
  }
  const seen_ids = new Set<number>()
  const views: QueryView[] = []
  for (let i = 0; i < attributes.queries.length; i += 1) {
    const parsed = parseStoredQueryEntry(attributes.queries[i], i)
    if (parsed === null || seen_ids.has(Number(parsed.id))) {
      continue
    }
    seen_ids.add(Number(parsed.id))
    views.push(parsed)
  }
  return {
    views: sortQueryViews(views),
    sidebar: parseSidebarCollapseOptions(attributes.sidebar),
  }
}

export function serializeRepositoryOptionsAttributes(
  data: RepositoryOptionsData,
): Item['attributes'] {
  const sorted_views = sortQueryViews(data.views)
  const queries: StoredQueryViewEntry[] = sorted_views.map(view => ({
    id: Number(view.id),
    name: view.name,
    index: view.index,
    listing: serializeQueryViewListing(view.listing),
    view_mode: view.view_mode,
  }))
  return {
    version: REPOSITORY_OPTIONS_VERSION,
    queries,
    sidebar: {
      query_views_collapsed: data.sidebar.query_views_collapsed,
      documents_collapsed: data.sidebar.documents_collapsed,
    },
  }
}

export function createDefaultQueryView(
  listing: ListingData,
  existing_views: readonly QueryView[] = [],
  default_view_mode: LibraryViewId = DEFAULT_QUERY_VIEW_MODE,
): QueryView {
  return {
    id: allocateNextQueryViewId(existing_views),
    name: '默认',
    index: getNextQueryViewIndex(existing_views),
    listing,
    view_mode: default_view_mode,
  }
}

export function allocateNextQueryViewId(views: readonly QueryView[]): ItemID {
  let max_id = 0
  for (const view of views) {
    const numeric = Number(view.id)
    if (Number.isSafeInteger(numeric) && numeric > max_id) {
      max_id = numeric
    }
  }
  return itemID(max_id + 1)
}

export function mergeQueryViewsById(
  primary: readonly QueryView[],
  secondary: readonly QueryView[],
): QueryView[] {
  const by_id = new Map<number, QueryView>()
  for (const view of primary) {
    by_id.set(Number(view.id), view)
  }
  for (const view of secondary) {
    const key = Number(view.id)
    if (!by_id.has(key)) {
      by_id.set(key, view)
    }
  }
  return sortQueryViews([...by_id.values()])
}

export function sortQueryViews(views: readonly QueryView[]): QueryView[] {
  return [...views].sort((a, b) => {
    if (a.index !== b.index) {
      return a.index - b.index
    }
    return Number(a.id) - Number(b.id)
  })
}

export function getNextQueryViewIndex(views: readonly QueryView[]): number {
  if (views.length === 0) {
    return 0
  }
  return Math.max(...views.map(view => view.index)) + 1
}

export function serializeQueryViewListing(listing: ListingData): string {
  return serializeListingAttribute(listing)
}

/**
 * Loads the singleton `sys/repository_options` Item, lazily migrating any
 * legacy `sys/repository_query` tag and `saved-query` Items into the single
 * consolidated options Item.
 */
export async function loadOrMigrateRepositoryOptions(
  client: RepositoryOptionsClient,
  default_listing: ListingData,
): Promise<LoadedRepositoryOptions> {
  const [existing_options_tag, legacy_tag] = await Promise.all([
    client.getTagByName(REPOSITORY_OPTIONS_TAG_NAME),
    client.getTagByName(LEGACY_REPOSITORY_QUERY_TAG_NAME),
  ])

  const options_items = existing_options_tag === null
    ? []
    : await client.listItemsByTag(existing_options_tag.id)
  const legacy_items = (
    legacy_tag === null || legacy_tag.id === existing_options_tag?.id
  )
    ? []
    : await client.listItemsByTag(legacy_tag.id)

  const canonical_candidates = options_items.filter(isRepositoryOptionsItem)
  const primary_item = canonical_candidates[0] ?? null
  const extra_canonical_items = canonical_candidates.slice(1)
  const stray_legacy_in_options = options_items.filter(item => !isRepositoryOptionsItem(item))

  // Fast path: canonical singleton already exists, non-empty queries, and nothing to migrate/clean.
  if (
    primary_item !== null
    && primary_item.kind === REPOSITORY_OPTIONS_ITEM_KIND
    && extra_canonical_items.length === 0
    && stray_legacy_in_options.length === 0
    && legacy_tag === null
  ) {
    const parsed = parseRepositoryOptionsAttributes(primary_item.attributes)
    if (parsed !== null && parsed.views.length > 0) {
      return {
        options_item_id: primary_item.id,
        data: parsed,
      }
    }
  }

  let merged_views: QueryView[] = []
  let sidebar: SidebarCollapseOptions = { ...DEFAULT_SIDEBAR_COLLAPSE_OPTIONS }

  for (const candidate of canonical_candidates) {
    const parsed = parseRepositoryOptionsAttributes(candidate.attributes)
    if (parsed !== null) {
      merged_views = mergeQueryViewsById(merged_views, parsed.views)
      if (candidate.id === primary_item?.id) {
        sidebar = parsed.sidebar
      }
    }
  }

  const all_legacy_query_items = [...stray_legacy_in_options, ...legacy_items]
  if (all_legacy_query_items.length > 0) {
    const legacy_views = sortQueryViews(all_legacy_query_items.map(parseQueryView))
    merged_views = mergeQueryViewsById(merged_views, legacy_views)
  }

  if (merged_views.length === 0) {
    merged_views = [createDefaultQueryView(default_listing)]
  }

  const next_data: RepositoryOptionsData = {
    views: sortQueryViews(merged_views),
    sidebar,
  }
  const serialized = serializeRepositoryOptionsAttributes(next_data)

  let target_tag_id: TagID
  let should_delete_legacy_tag = false

  if (existing_options_tag !== null) {
    target_tag_id = existing_options_tag.id
    should_delete_legacy_tag = legacy_tag !== null && legacy_tag.id !== existing_options_tag.id
  } else if (legacy_tag !== null) {
    await client.updateTagTitle(legacy_tag.id, REPOSITORY_OPTIONS_TAG_NAME)
    target_tag_id = legacy_tag.id
  } else {
    const created_tag = await client.getOrCreateTag(REPOSITORY_OPTIONS_TAG_NAME)
    target_tag_id = created_tag.id
  }

  let target_item_id: ItemID
  if (primary_item !== null && primary_item.kind === REPOSITORY_OPTIONS_ITEM_KIND) {
    await client.updateItemAttributes(primary_item.id, serialized)
    target_item_id = primary_item.id
  } else {
    const created_item = await client.createOptionsItem(target_tag_id, serialized)
    target_item_id = created_item.id
  }

  const obsolete_items = [
    ...(primary_item !== null && primary_item.id !== target_item_id ? [primary_item] : []),
    ...extra_canonical_items,
    ...all_legacy_query_items,
  ]
  const seen_delete_ids = new Set<number>([Number(target_item_id)])
  for (const obsolete of obsolete_items) {
    const numeric_id = Number(obsolete.id)
    if (seen_delete_ids.has(numeric_id)) {
      continue
    }
    seen_delete_ids.add(numeric_id)
    await client.deleteItem(obsolete.id)
  }

  if (should_delete_legacy_tag && legacy_tag !== null) {
    await client.deleteTag(legacy_tag.id)
  }

  return {
    options_item_id: target_item_id,
    data: next_data,
  }
}
