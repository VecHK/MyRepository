import type { Attributes } from '../../../shared/attributes'
import { parseBlobGcOptions, type BlobGcOptions } from '../../../shared/blob-gc'
import { itemID, REPOSITORY_OPTIONS_ALIAS, type Item, type ItemID } from '../../../shared/item'
import type { Tag, TagID } from '../../../shared/tag'
import {
  CONTENT_POLICY_VALUES,
  DEFAULT_CONTENT_POLICY,
  type ContentPolicy,
} from '../../content-policy'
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
export const REPOSITORY_OPTIONS_VERSION = 2 as const
export const QUERY_VIEW_VIEW_MODE_ATTRIBUTE = 'view_mode'
const DEFAULT_QUERY_VIEW_MODE: LibraryViewId = 'grid'

export const DOCUMENT_FONT_SIZE_TICKS = [10, 12, 16, 20, 24] as const
export type DocumentFontSize = typeof DOCUMENT_FONT_SIZE_TICKS[number]
export const DEFAULT_DOCUMENT_FONT_SIZE: DocumentFontSize = 16

export type SidebarOptions = {
  query_views_collapsed: boolean
  documents_collapsed: boolean
  document_expanded_ids: ItemID[]
  content_policy: ContentPolicy
}

/** Backwards-compatible type alias. */
export type SidebarCollapseOptions = SidebarOptions

export const DEFAULT_SIDEBAR_OPTIONS: SidebarOptions = {
  query_views_collapsed: false,
  documents_collapsed: false,
  document_expanded_ids: [],
  content_policy: DEFAULT_CONTENT_POLICY,
}

export const DEFAULT_SIDEBAR_COLLAPSE_OPTIONS = DEFAULT_SIDEBAR_OPTIONS

export type DocumentEditorOptions = {
  font_size: DocumentFontSize
}

export const DEFAULT_DOCUMENT_EDITOR_OPTIONS: DocumentEditorOptions = {
  font_size: DEFAULT_DOCUMENT_FONT_SIZE,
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
  blob_gc?: BlobGcOptions
  views: QueryView[]
  sidebar: SidebarOptions
  document_editor: DocumentEditorOptions
}

export type LegacySidebarPreferencesSeed = {
  document_expanded_ids?: readonly ItemID[]
  content_policy?: ContentPolicy
}

export type RepositoryOptionsClient = {
  getItemByAlias: (alias: string) => Promise<Item | null>
  ensureOptionsAlias: (item_id: ItemID) => Promise<void>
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

function isValidContentPolicy(value: unknown): value is ContentPolicy {
  return (
    typeof value === 'string'
    && (CONTENT_POLICY_VALUES as readonly string[]).includes(value)
  )
}

export function isDocumentFontSize(value: unknown): value is DocumentFontSize {
  return (
    typeof value === 'number'
    && (DOCUMENT_FONT_SIZE_TICKS as readonly number[]).includes(value)
  )
}

export function parseDocumentFontSize(value: unknown): DocumentFontSize {
  return isDocumentFontSize(value) ? value : DEFAULT_DOCUMENT_FONT_SIZE
}

export function normalizeExpandedItemIds(raw: unknown): ItemID[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const seen = new Set<number>()
  const result: ItemID[] = []
  for (const entry of raw) {
    if (
      typeof entry === 'number'
      && Number.isSafeInteger(entry)
      && entry > 0
      && !seen.has(entry)
    ) {
      seen.add(entry)
      result.push(itemID(entry))
    }
  }
  return result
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

export function parseSidebarOptions(
  raw: unknown,
  seed?: LegacySidebarPreferencesSeed,
): SidebarOptions {
  if (!isRecord(raw)) {
    return {
      query_views_collapsed: DEFAULT_SIDEBAR_OPTIONS.query_views_collapsed,
      documents_collapsed: DEFAULT_SIDEBAR_OPTIONS.documents_collapsed,
      document_expanded_ids: seed?.document_expanded_ids !== undefined
        ? normalizeExpandedItemIds(seed.document_expanded_ids)
        : [],
      content_policy: seed?.content_policy ?? DEFAULT_CONTENT_POLICY,
    }
  }
  return {
    query_views_collapsed: raw.query_views_collapsed === true,
    documents_collapsed: raw.documents_collapsed === true,
    document_expanded_ids: Array.isArray(raw.document_expanded_ids)
      ? normalizeExpandedItemIds(raw.document_expanded_ids)
      : (
        seed?.document_expanded_ids !== undefined
          ? normalizeExpandedItemIds(seed.document_expanded_ids)
          : []
      ),
    content_policy: isValidContentPolicy(raw.content_policy)
      ? raw.content_policy
      : (seed?.content_policy ?? DEFAULT_CONTENT_POLICY),
  }
}

export const parseSidebarCollapseOptions = parseSidebarOptions

export function parseDocumentEditorOptions(raw: unknown): DocumentEditorOptions {
  if (!isRecord(raw)) {
    return { ...DEFAULT_DOCUMENT_EDITOR_OPTIONS }
  }
  return {
    font_size: parseDocumentFontSize(raw.font_size),
  }
}

function hasCompleteCurrentSchema(attributes: Item['attributes']): boolean {
  if (attributes.version !== REPOSITORY_OPTIONS_VERSION) {
    return false
  }
  if (!isRecord(attributes.sidebar) || !isRecord(attributes.document_editor)) {
    return false
  }
  return (
    typeof attributes.sidebar.query_views_collapsed === 'boolean'
    && typeof attributes.sidebar.documents_collapsed === 'boolean'
    && Array.isArray(attributes.sidebar.document_expanded_ids)
    && isValidContentPolicy(attributes.sidebar.content_policy)
    && isDocumentFontSize(attributes.document_editor.font_size)
  )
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
  seed?: LegacySidebarPreferencesSeed,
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
    sidebar: parseSidebarOptions(attributes.sidebar, seed),
    document_editor: parseDocumentEditorOptions(attributes.document_editor),
    blob_gc: parseBlobGcOptions(attributes.blob_gc),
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
    blob_gc: parseBlobGcOptions(data.blob_gc),
    queries,
    sidebar: {
      query_views_collapsed: data.sidebar.query_views_collapsed,
      documents_collapsed: data.sidebar.documents_collapsed,
      document_expanded_ids: normalizeExpandedItemIds(data.sidebar.document_expanded_ids).map(Number),
      content_policy: data.sidebar.content_policy,
    },
    document_editor: {
      font_size: parseDocumentFontSize(data.document_editor.font_size),
    },
  }
}

export function areSidebarOptionsEqual(a: SidebarOptions, b: SidebarOptions): boolean {
  if (
    a.query_views_collapsed !== b.query_views_collapsed
    || a.documents_collapsed !== b.documents_collapsed
    || a.content_policy !== b.content_policy
    || a.document_expanded_ids.length !== b.document_expanded_ids.length
  ) {
    return false
  }
  for (let i = 0; i < a.document_expanded_ids.length; i += 1) {
    if (a.document_expanded_ids[i] !== b.document_expanded_ids[i]) {
      return false
    }
  }
  return true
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

export function reorderQueryViews(views: QueryView[], sourceId: ItemID, targetId: ItemID): QueryView[] {
  if (sourceId === targetId) return views
  const ordered = sortQueryViews(views)
  const from = ordered.findIndex(view => view.id === sourceId)
  const to = ordered.findIndex(view => view.id === targetId)
  if (from < 0 || to < 0) return views
  const [moved] = ordered.splice(from, 1)
  ordered.splice(to, 0, moved)
  return ordered.map((view, index) => view.index === index ? view : { ...view, index })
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
 * Loads the singleton `sys/repository/options` Item, lazily migrating any
 * legacy `sys/repository_query` tag, `saved-query` Items, or v1 options
 * attributes into the current consolidated options Item.
 */
export async function loadOrMigrateRepositoryOptions(
  client: RepositoryOptionsClient,
  default_listing: ListingData,
  legacy_sidebar_seed?: LegacySidebarPreferencesSeed,
): Promise<LoadedRepositoryOptions> {
  const bound = await client.getItemByAlias(REPOSITORY_OPTIONS_ALIAS)
  if (bound !== null) {
    if (bound.role !== 'entity' || bound.kind !== REPOSITORY_OPTIONS_ITEM_KIND) {
      throw new Error(`仓库选项别名绑定到无效项目 #${bound.id}`)
    }
    if (hasCompleteCurrentSchema(bound.attributes)) {
      const data = parseRepositoryOptionsAttributes(bound.attributes)
      if (data?.views.length) return { options_item_id: bound.id, data }
    }
  }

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

  const candidates = options_items.filter(isRepositoryOptionsItem)
  const canonical_candidates = bound === null ? candidates : [bound, ...candidates.filter(item => item.id !== bound.id)]
  const primary_item = canonical_candidates[0] ?? null
  const extra_canonical_items = canonical_candidates.slice(1)
  const stray_legacy_in_options = options_items.filter(item => !isRepositoryOptionsItem(item))

  // Fast path: canonical v2 singleton already exists, non-empty queries, and nothing to migrate/clean.
  if (
    primary_item !== null
    && primary_item.kind === REPOSITORY_OPTIONS_ITEM_KIND
    && hasCompleteCurrentSchema(primary_item.attributes)
    && extra_canonical_items.length === 0
    && stray_legacy_in_options.length === 0
    && legacy_tag === null
  ) {
    const parsed = parseRepositoryOptionsAttributes(primary_item.attributes)
    if (parsed !== null && parsed.views.length > 0) {
      await client.ensureOptionsAlias(primary_item.id)
      return {
        options_item_id: primary_item.id,
        data: parsed,
      }
    }
  }

  let merged_views: QueryView[] = []
  let sidebar: SidebarOptions = parseSidebarOptions(null, legacy_sidebar_seed)
  let document_editor: DocumentEditorOptions = { ...DEFAULT_DOCUMENT_EDITOR_OPTIONS }

  for (const candidate of canonical_candidates) {
    const parsed = parseRepositoryOptionsAttributes(
      candidate.attributes,
      legacy_sidebar_seed,
    )
    if (parsed !== null) {
      merged_views = mergeQueryViewsById(merged_views, parsed.views)
      if (candidate.id === primary_item?.id) {
        sidebar = parsed.sidebar
        document_editor = parsed.document_editor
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
    blob_gc: parseBlobGcOptions(primary_item?.attributes.blob_gc),
    views: sortQueryViews(merged_views),
    sidebar,
    document_editor,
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

  let target: Item
  if (primary_item !== null && primary_item.kind === REPOSITORY_OPTIONS_ITEM_KIND) {
    await client.updateItemAttributes(primary_item.id, serialized)
    target = primary_item
  } else {
    target = await client.createOptionsItem(target_tag_id, serialized)
  }
  const target_item_id = target.id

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
  if (target.alias !== REPOSITORY_OPTIONS_ALIAS) await client.ensureOptionsAlias(target_item_id)

  return {
    options_item_id: target_item_id,
    data: next_data,
  }
}
