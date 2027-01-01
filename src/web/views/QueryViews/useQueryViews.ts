import { useCallback, useEffect, useRef, useState } from 'react'

import { parseRawItem, parseRawItems } from '../../../shared/item'
import type { ItemID, Item_raw } from '../../../shared/item'
import { requestAction } from 'web/api/action'
import {
  CONTENT_POLICY_STORAGE_KEY,
  parseContentPolicy,
} from 'web/content-policy'
import type { LibraryViewId } from '../Library/display'
import { DEFAULT_LIBRARY_VIEW_ID } from '../Library/view-registry'
import {
  getListingPreference,
  type ListingData,
} from '../ListingBar/listing-data'
import {
  DEFAULT_DOCUMENT_EDITOR_OPTIONS,
  DEFAULT_SIDEBAR_OPTIONS,
  REPOSITORY_OPTIONS_ITEM_KIND,
  REPOSITORY_OPTIONS_ITEM_TITLE,
  allocateNextQueryViewId,
  areSidebarOptionsEqual,
  createDefaultQueryView,
  getNextQueryViewIndex,
  loadOrMigrateRepositoryOptions,
  normalizeExpandedItemIds,
  parseDocumentFontSize,
  reorderQueryViews,
  serializeRepositoryOptionsAttributes,
  sortQueryViews,
  type DocumentEditorOptions,
  type DocumentFontSize,
  type LegacySidebarPreferencesSeed,
  type LoadedRepositoryOptions,
  type QueryView,
  type RepositoryOptionsClient,
  type RepositoryOptionsData,
  type SidebarOptions,
} from './query-view-data'

const LEGACY_DOCUMENT_EXPANDED_STORAGE_KEY = 'document-expanded-v1'

const defaultClient: RepositoryOptionsClient = {
  getItemByAlias: alias => requestAction('getItemByAlias', { alias }),
  async ensureOptionsAlias(item_id) {
    await requestAction('ensureRepositoryOptionsAlias', { item_id })
  },
  getTagByName: name => requestAction('getTagByName', name),
  getOrCreateTag: name => requestAction('getTagIfNoexistsWillCreateIt', name),
  async updateTagTitle(id, title) {
    await requestAction('updateTag', { id, data: { title } })
  },
  async deleteTag(id) {
    await requestAction('deleteTag', { tag_id: id })
  },
  async listItemsByTag(tag_id) {
    const raw_items = await requestAction('listingItemAdvanced', {
      after_id: undefined,
      filter_groups: [{
        invert: false,
        logic: 'and',
        rules: [{
          name: 'has_tag',
          input: tag_id,
          logic: 'and',
          invert: false,
        }],
      }],
      sort_by: 'id',
      desc: false,
      limit: 1000,
    })
    return parseRawItems(raw_items as unknown as Item_raw[])
  },
  async createOptionsItem(tag_id, attributes) {
    const raw_item = await requestAction('addItem', {
      role: 'entity',
      kind: REPOSITORY_OPTIONS_ITEM_KIND,
      title: REPOSITORY_OPTIONS_ITEM_TITLE,
      tags: [tag_id],
      attributes,
      release_date: null,
    })
    return parseRawItem(raw_item as unknown as Item_raw)
  },
  async updateItemAttributes(item_id, attributes) {
    await requestAction('updateItem', {
      id: item_id,
      data: { attributes },
    })
  },
  async deleteItem(item_id) {
    await requestAction('deleteItem', item_id)
  },
}

function readLegacySidebarSeedFromStorage(): LegacySidebarPreferencesSeed {
  const seed: LegacySidebarPreferencesSeed = {}
  try {
    const raw_policy = window.localStorage.getItem(CONTENT_POLICY_STORAGE_KEY)
    if (raw_policy !== null) {
      seed.content_policy = parseContentPolicy(raw_policy)
    }
  } catch {
    // localStorage is optional
  }
  try {
    const raw_expanded = window.localStorage.getItem(LEGACY_DOCUMENT_EXPANDED_STORAGE_KEY)
    if (raw_expanded !== null) {
      seed.document_expanded_ids = normalizeExpandedItemIds(JSON.parse(raw_expanded))
    }
  } catch {
    // localStorage is optional
  }
  return seed
}

function clearLegacySidebarStorage(): void {
  try {
    window.localStorage.removeItem(CONTENT_POLICY_STORAGE_KEY)
    window.localStorage.removeItem(LEGACY_DOCUMENT_EXPANDED_STORAGE_KEY)
  } catch {
    // localStorage is optional
  }
}

let inflight_initial_load: Promise<LoadedRepositoryOptions> | null = null

function loadSharedRepositoryOptions(): Promise<LoadedRepositoryOptions> {
  if (inflight_initial_load !== null) {
    return inflight_initial_load
  }
  const task = loadOrMigrateRepositoryOptions(
    defaultClient,
    getListingPreference(),
    readLegacySidebarSeedFromStorage(),
  ).then(loaded => {
    clearLegacySidebarStorage()
    return loaded
  }).finally(() => {
    if (inflight_initial_load === task) {
      inflight_initial_load = null
    }
  })
  inflight_initial_load = task
  return task
}

export type SidebarOptionsUpdater =
  | Partial<SidebarOptions>
  | ((current: SidebarOptions) => Partial<SidebarOptions> | null)

export function useQueryViews() {
  const [views, setViews] = useState<QueryView[]>([])
  const [sidebar_options, setSidebarOptionsState] = useState<SidebarOptions>(
    () => ({
      ...DEFAULT_SIDEBAR_OPTIONS,
      document_expanded_ids: [...DEFAULT_SIDEBAR_OPTIONS.document_expanded_ids],
    }),
  )
  const [document_editor_options, setDocumentEditorOptionsState] = useState<DocumentEditorOptions>(
    () => ({ ...DEFAULT_DOCUMENT_EDITOR_OPTIONS }),
  )
  const [loading, setLoading] = useState(true)

  const options_item_id_ref = useRef<ItemID | null>(null)
  const data_ref = useRef<RepositoryOptionsData>({
    views: [],
    sidebar: {
      ...DEFAULT_SIDEBAR_OPTIONS,
      document_expanded_ids: [],
    },
    document_editor: { ...DEFAULT_DOCUMENT_EDITOR_OPTIONS },
  })
  const write_queue_ref = useRef<Promise<void>>(Promise.resolve())

  const applyData = useCallback((next_data: RepositoryOptionsData) => {
    const normalized: RepositoryOptionsData = {
      views: sortQueryViews(next_data.views),
      blob_gc: next_data.blob_gc,
      sidebar: {
        ...next_data.sidebar,
        document_expanded_ids: normalizeExpandedItemIds(next_data.sidebar.document_expanded_ids),
      },
      document_editor: {
        font_size: parseDocumentFontSize(next_data.document_editor.font_size),
      },
    }
    data_ref.current = normalized
    setViews(previous => previous.length === normalized.views.length &&
      previous.every((view, index) => view === normalized.views[index]) ? previous : normalized.views)
    setSidebarOptionsState(normalized.sidebar)
    setDocumentEditorOptionsState(normalized.document_editor)
  }, [])

  useEffect(() => {
    let active = true
    setLoading(true)
    loadSharedRepositoryOptions()
      .then(loaded => {
        if (!active) {
          return
        }
        options_item_id_ref.current = loaded.options_item_id
        applyData(loaded.data)
      })
      .catch(error => {
        console.warn('加载仓库选项失败', error)
        if (active) {
          applyData({
            views: [],
            sidebar: {
              ...DEFAULT_SIDEBAR_OPTIONS,
              document_expanded_ids: [],
            },
            document_editor: { ...DEFAULT_DOCUMENT_EDITOR_OPTIONS },
          })
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false)
        }
      })
    return () => {
      active = false
    }
  }, [applyData])

  const enqueuePersist = useCallback((
    mutate_fn: (current: RepositoryOptionsData) => RepositoryOptionsData | null,
  ): Promise<void> => {
    const optimistic = mutate_fn(data_ref.current)
    if (optimistic === null) {
      return Promise.resolve()
    }
    applyData(optimistic)

    const next_write = write_queue_ref.current
      .catch(() => undefined)
      .then(async () => {
        const snapshot = data_ref.current
        const serialized = serializeRepositoryOptionsAttributes(snapshot)
        const existing_id = options_item_id_ref.current
        if (existing_id !== null) {
          await defaultClient.updateItemAttributes(existing_id, serialized)
          return
        }
        // A failed read must not turn a later edit into a second singleton.
        throw new Error('仓库选项尚未加载，请刷新后重试')
      })
    write_queue_ref.current = next_write.catch(error => {
      console.warn('保存仓库选项失败', error)
    })
    return next_write
  }, [applyData])

  const addView = useCallback(async (
    name: string,
    listing: ListingData,
  ): Promise<QueryView> => {
    const current_views = data_ref.current.views
    const view: QueryView = {
      id: allocateNextQueryViewId(current_views),
      name,
      index: getNextQueryViewIndex(current_views),
      listing,
      view_mode: DEFAULT_LIBRARY_VIEW_ID,
    }
    await enqueuePersist(current => ({
      ...current,
      views: sortQueryViews([...current.views, view]),
    }))
    return view
  }, [enqueuePersist])

  const listingTimer = useRef<number | null>(null)
  const flushViewSave = useCallback(() => {
    if (listingTimer.current === null) return
    window.clearTimeout(listingTimer.current)
    listingTimer.current = null
    void enqueuePersist(current => current).catch(() => undefined)
  }, [enqueuePersist])
  useEffect(() => {
    window.addEventListener('pagehide', flushViewSave)
    return () => {
      window.removeEventListener('pagehide', flushViewSave)
      flushViewSave()
    }
  }, [flushViewSave])

  const updateViewListing = useCallback((
    view: QueryView,
    listing: ListingData,
  ) => {
    const current = data_ref.current
    if (!current.views.some(item => item.id === view.id)) return
    applyData({
      ...current,
      views: current.views.map(item => item.id === view.id ? { ...item, listing } : item),
    })
    if (listingTimer.current !== null) window.clearTimeout(listingTimer.current)
    listingTimer.current = window.setTimeout(flushViewSave, 300)
  }, [applyData, flushViewSave])

  const updateViewMode = useCallback(async (
    view_id: ItemID,
    view_mode: LibraryViewId,
  ) => {
    await enqueuePersist(current => {
      const target = current.views.find(item => item.id === view_id)
      if (target === undefined || target.view_mode === view_mode) {
        return null
      }
      return {
        ...current,
        views: current.views.map(item => (
          item.id === view_id ? { ...item, view_mode } : item
        )),
      }
    })
  }, [enqueuePersist])

  const deleteView = useCallback(async (
    view_id: ItemID,
    fallback_listing: ListingData,
  ): Promise<QueryView[]> => {
    let remaining = data_ref.current.views.filter(view => view.id !== view_id)
    if (remaining.length === 0) {
      remaining = [createDefaultQueryView(
        fallback_listing,
        data_ref.current.views,
        DEFAULT_LIBRARY_VIEW_ID,
      )]
    }
    remaining = sortQueryViews(remaining)
    await enqueuePersist(current => ({
      ...current,
      views: remaining,
    }))
    return remaining
  }, [enqueuePersist])

  const updateSidebarOptions = useCallback((
    updater: SidebarOptionsUpdater,
  ): Promise<void> => {
    return enqueuePersist(current => {
      const patch = typeof updater === 'function'
        ? updater(current.sidebar)
        : updater
      if (patch === null) {
        return null
      }
      const next_sidebar: SidebarOptions = {
        ...current.sidebar,
        ...patch,
        document_expanded_ids: patch.document_expanded_ids !== undefined
          ? normalizeExpandedItemIds(patch.document_expanded_ids)
          : current.sidebar.document_expanded_ids,
      }
      if (areSidebarOptionsEqual(next_sidebar, current.sidebar)) {
        return null
      }
      return {
        ...current,
        sidebar: next_sidebar,
      }
    })
  }, [enqueuePersist])

  const updateDocumentFontSize = useCallback((
    font_size: DocumentFontSize,
  ): Promise<void> => {
    const normalized = parseDocumentFontSize(font_size)
    return enqueuePersist(current => {
      if (current.document_editor.font_size === normalized) {
        return null
      }
      return {
        ...current,
        document_editor: {
          ...current.document_editor,
          font_size: normalized,
        },
      }
    })
  }, [enqueuePersist])

  const moveView = useCallback(async (sourceId: ItemID, targetId: ItemID) => {
    const previous = data_ref.current
    const reordered = reorderQueryViews(previous.views, sourceId, targetId)
    if (reordered === previous.views) return

    const write = enqueuePersist(current => ({ ...current, views: reordered }))
    const optimistic = data_ref.current
    try {
      await write
    } catch (error) {
      // A later queued write already includes the latest order and preferences.
      if (data_ref.current === optimistic) applyData(previous)
      throw error
    }
  }, [applyData, enqueuePersist])

  return {
    views,
    moveView,
    sidebar_options,
    sidebar_collapse: sidebar_options,
    document_editor_options,
    loading,
    addView,
    flushViewSave,
    updateViewListing,
    updateViewMode,
    deleteView,
    updateSidebarOptions,
    updateSidebarCollapse: updateSidebarOptions,
    updateDocumentFontSize,
  }
}
