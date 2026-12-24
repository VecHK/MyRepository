import { useCallback, useEffect, useRef, useState } from 'react'

import { parseRawItem, parseRawItems } from '../../../shared/item'
import type { ItemID, Item_raw } from '../../../shared/item'
import { requestAction } from 'web/api/action'
import type { LibraryViewId } from '../Library/display'
import { DEFAULT_LIBRARY_VIEW_ID } from '../Library/view-registry'
import {
  getListingPreference,
  type ListingData,
} from '../ListingBar/listing-data'
import {
  DEFAULT_SIDEBAR_COLLAPSE_OPTIONS,
  REPOSITORY_OPTIONS_ITEM_KIND,
  REPOSITORY_OPTIONS_ITEM_TITLE,
  REPOSITORY_OPTIONS_TAG_NAME,
  allocateNextQueryViewId,
  createDefaultQueryView,
  getNextQueryViewIndex,
  loadOrMigrateRepositoryOptions,
  serializeRepositoryOptionsAttributes,
  sortQueryViews,
  type LoadedRepositoryOptions,
  type QueryView,
  type RepositoryOptionsClient,
  type RepositoryOptionsData,
  type SidebarCollapseOptions,
} from './query-view-data'

const defaultClient: RepositoryOptionsClient = {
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

let inflight_initial_load: Promise<LoadedRepositoryOptions> | null = null

function loadSharedRepositoryOptions(): Promise<LoadedRepositoryOptions> {
  if (inflight_initial_load !== null) {
    return inflight_initial_load
  }
  const task = loadOrMigrateRepositoryOptions(
    defaultClient,
    getListingPreference(),
  ).finally(() => {
    if (inflight_initial_load === task) {
      inflight_initial_load = null
    }
  })
  inflight_initial_load = task
  return task
}

export function useQueryViews() {
  const [views, setViews] = useState<QueryView[]>([])
  const [sidebar_collapse, setSidebarCollapseState] = useState<SidebarCollapseOptions>(
    DEFAULT_SIDEBAR_COLLAPSE_OPTIONS,
  )
  const [loading, setLoading] = useState(true)

  const options_item_id_ref = useRef<ItemID | null>(null)
  const data_ref = useRef<RepositoryOptionsData>({
    views: [],
    sidebar: { ...DEFAULT_SIDEBAR_COLLAPSE_OPTIONS },
  })
  const write_queue_ref = useRef<Promise<void>>(Promise.resolve())

  const applyData = useCallback((next_data: RepositoryOptionsData) => {
    const normalized: RepositoryOptionsData = {
      views: sortQueryViews(next_data.views),
      sidebar: { ...next_data.sidebar },
    }
    data_ref.current = normalized
    setViews(normalized.views)
    setSidebarCollapseState(normalized.sidebar)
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
            sidebar: { ...DEFAULT_SIDEBAR_COLLAPSE_OPTIONS },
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
        const tag = await defaultClient.getOrCreateTag(REPOSITORY_OPTIONS_TAG_NAME)
        const created = await defaultClient.createOptionsItem(tag.id, serialized)
        options_item_id_ref.current = created.id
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

  const updateViewListing = useCallback(async (
    view: QueryView,
    listing: ListingData,
  ) => {
    await enqueuePersist(current => {
      if (!current.views.some(item => item.id === view.id)) {
        return null
      }
      return {
        ...current,
        views: current.views.map(item => (
          item.id === view.id ? { ...item, listing } : item
        )),
      }
    })
  }, [enqueuePersist])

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

  const updateSidebarCollapse = useCallback((
    patch: Partial<SidebarCollapseOptions>,
  ): Promise<void> => {
    return enqueuePersist(current => {
      const next_sidebar: SidebarCollapseOptions = {
        ...current.sidebar,
        ...patch,
      }
      if (
        next_sidebar.query_views_collapsed === current.sidebar.query_views_collapsed
        && next_sidebar.documents_collapsed === current.sidebar.documents_collapsed
      ) {
        return null
      }
      return {
        ...current,
        sidebar: next_sidebar,
      }
    })
  }, [enqueuePersist])

  return {
    views,
    sidebar_collapse,
    loading,
    addView,
    updateViewListing,
    updateViewMode,
    deleteView,
    updateSidebarCollapse,
  }
}
