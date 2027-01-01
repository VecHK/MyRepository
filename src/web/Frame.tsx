import type { ContentItemView } from '../shared/item'
import { ReactNode, Suspense, lazy, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Signal } from 'vait'
import { PaneLayout } from './workspace/PaneLayout'
import { PaneContext, useWorkspace, type Navigation, type Workspace } from './workspace/useWorkspace'
import type { Pane } from './workspace/layout'
import { changes, useChanges, useItemWindow } from './api/item-store'
import { DEFAULT_LISTING_DATA } from './views/ListingBar/listing-data'
import { item_tag_ids } from '../shared/item'
import type { Item, ItemID } from '../shared/item'
import type { Tag } from '../shared/tag'
import type { FilterGroup } from '../shared/filter'
import { blobUrl, requestAction } from './api/action'
import SideBarView, { SelectedItemsTagEditor } from './views/sidebar'
import { useListing } from './views/ListingBar'
import { appAlert, appConfirm } from './components/WindowDialog'
import Spinner from './components/Spinner'
import type { CoverClickEvent } from './views/Library/types'
import PhotoDetail, { prepareDetail, Detail } from './components/Detail'
import { findListByProperty } from './utils/common'
import MangaViewer from './components/MangaViewer'
import QueryViews from './views/QueryViews'
import { useQueryViews } from './views/QueryViews/useQueryViews'
import { RankQueryBar } from './views/RankQuery'
import {
  buildRankAuthorFilters,
  buildRankedMangaFilters,
  type FrameQuery,
  type RankValue,
} from './views/RankQuery/query'
import type { QueryView } from './views/QueryViews/query-view-data'
import Library from './views/Library'
import GalleryItemsView from './views/Library/GalleryItemsView'
import RelatedItemsView from './views/Library/RelatedItemsView'
import { CoverFlowTagEditorContext } from './views/Library/coverflow-tag-editor-context'
import {
  getCoverFlowTagEditorItems,
  getSelectedRootItems,
  hasChildItems,
} from './views/Library/selection'
import { subscribe_item_deletions } from './views/Library/shared/item-updates'
import { isDocumentRole, type DocumentNode } from '../shared/item'
import { useDocuments } from './views/Documents/useDocuments'
import DocumentSidebar from './views/Documents/DocumentSidebar'
import DocumentEditor from './views/Documents/DocumentEditor'
import { buildDocumentPath } from './app-routes'
import { has_item_drag_data } from './views/Library/shared/item-drag'
import BookTextureDialog from './views/Bookshelf/BookTextureDialog'
import LibraryViewActions from './views/Library/LibraryViewActions'
import ViewModeMenu from './views/Library/ViewModeMenu'
import { RefreshIcon } from './views/Library/shared/ViewIcons'
import { parseLibraryViewId, type LibraryViewId } from './views/Library/display'
import {
  DEFAULT_LIBRARY_VIEW_ID,
  LIBRARY_VIEWS,
  LIBRARY_VIEW_IDS,
} from './views/Library/view-registry'
import { useLibraryViewControls } from './views/Library/useLibraryViewControls'
import HomeView from './views/Home'
import BlobCleanView from './views/BlobClean'
import PreferencesView from './views/Preferences'
import RepositoryIntegrityView from './views/RepositoryIntegrity'
import ViewedView from './views/Viewed'
import { withContentPolicyFilter } from './content-policy'
import {
  get_listing_anchor_generation,
  load_listing_anchor,
  reset_listing_anchors_for_pane,
  save_listing_anchor,
  type ListingAnchor,
} from './views/Library/shared/listing-anchor-storage'
import { useContentPolicy } from './hooks/useContentPolicy'
import { useQuickTags } from './hooks/useQuickTags'
import TagManagerView from './views/TagManager'
import { buildTagManagerFilterGroups } from './views/TagManager/filter'
import BulkTransformView from './views/BulkTransform'
import ImportView from './views/Import'
import {
  collect_import_drop,
  collect_import_image_drag,
  get_import_drag_kind,
  has_import_clipboard_file,
  type ImportDropPayload,
} from './views/Import/import-drop'
import {
  buildBlobCleanPath,
  buildBasePath,
  buildComponentPlaygroundPath,
  buildGalleryItemsPath,
  buildMangaViewerPath,
  buildPreferencesPath,
  buildRepositoryIntegrityPath,
  buildQueryViewPath,
  buildRelatedItemsPath,
  buildRankSearch,
  buildTagManagerPath,
} from './app-routes'

const RANK_AUTHOR_LIMIT = 50
const RANK_ITEM_LIMIT = 200
const DEFAULT_LISTING_LIMIT = 256
const APPEND_LOADING_DELAY_MS = 300
const LISTING_BACKWARD_LIMIT = 256

const ComponentPlayground = import.meta.env.DEV
  ? lazy(() => import('./views/ComponentPlayground'))
  : null

async function rankItems(
  rank: RankValue,
  content_filter: FilterGroup | null,
) {
  const author_tag = await requestAction('getTagIfNoexistsWillCreateIt', 'type/author')

  const ranked_items = await requestAction('listingItemAdvanced', {
    filter_groups: buildRankAuthorFilters(author_tag.id, rank),
    sort_by: 'release_date',
    desc: false,
    limit: RANK_AUTHOR_LIMIT,
  })

  return requestAction('listingItemAdvanced', {
    filter_groups: withContentPolicyFilter(
      buildRankedMangaFilters(ranked_items.map(item => item.title)),
      content_filter,
    ),
    sort_by: 'release_date',
    desc: false,
    limit: RANK_ITEM_LIMIT,
  })
}

type ItemsViewProps = {
  items: Item[]
  quick_tags: Tag[]
  selected: ItemID[]
  onSelect(ids: ItemID[]): void
  onClickCover(ev: CoverClickEvent, item_id: ItemID): void
  onRenameItem(item: Item, title: string): void
  onSetupBookTexture(item: Item): void
  onSetViewed(item: Item, viewed_at: number | null): void
  onDeleteItem(item: Item): void
  onDeleteSelected(): void
  onOpenRelatedItems(item: Item): void
  onOpenGalleryItems(item: Item): void
  onToggleItemTag(item: Item, tag: Tag): void | Promise<void>
  onReachEnd(): void
  onReachStart?: () => void
  restore_anchor?: ListingAnchor | null
  on_anchor_restored?: () => void
}

function MainView({
  items,
  quick_tags,
  selected,
  onSelect,
  onClickCover,
  onRenameItem,
  onSetupBookTexture,
  onSetViewed,
  onDeleteItem,
  onDeleteSelected,
  onOpenRelatedItems,
  onOpenGalleryItems,
  onToggleItemTag,
  onReachEnd,
  onReachStart,
  restore_anchor,
  on_anchor_restored,
  topbar,
  loading,
  library_view_controls,
  on_refresh,
}: ItemsViewProps & {
  topbar: ReactNode
  loading: boolean
  library_view_controls: ReturnType<typeof useLibraryViewControls>
  on_refresh: () => void
}) {
  const {
    view_id,
    setViewId,
    multi_select,
    setMultiSelect,
  } = library_view_controls

  function toggle_multi_select() {
    if (multi_select) {
      onSelect([])
    }
    setMultiSelect(value => !value)
  }

  function select_only(item_id: ItemID) {
    onSelect([item_id])
  }

  function prepare_item_menu(item_id: ItemID) {
    setMultiSelect(false)
    if (selected.length !== 1 || selected[0] !== item_id) {
      onSelect([item_id])
    }
  }

  function toggle_select(item_id: ItemID) {
    setMultiSelect(true)
    const index = selected.indexOf(item_id)
    if (index === -1) {
      onSelect([...selected, item_id])
    } else {
      onSelect([
        ...selected.slice(0, index),
        ...selected.slice(index + 1),
      ])
    }
  }

  function select_many(item_ids: ItemID[]) {
    if (item_ids.length > 1) {
      setMultiSelect(true)
    }
    onSelect(item_ids)
  }

  return (
    <main className="main-view">
      <section className={`main-top-bar${view_id === 'coverflow' ? ' main-top-bar--coverflow' : ''}`}>
        <div className="main-top-bar-content">
          {!multi_select && (
            <div className="main-top-bar-leading-actions">
              <ViewModeMenu
                views={LIBRARY_VIEWS}
                active_id={view_id}
                on_change={setViewId}
                menu_align="start"
              />
              <button
                type="button"
                className="library-refresh-button"
                aria-label="刷新"
                title="刷新"
                onClick={on_refresh}
              >
                <RefreshIcon className="library-refresh-icon" />
              </button>
            </div>
          )}
          <div className="main-top-bar-left">
            {
              multi_select
                ? (
                  <div className="main-top-bar-selection-bar">
                    <div className="main-top-bar-selection-hint">请选择项目</div>
                    {
                      selected.length > 0 && (
                        <button
                          type="button"
                          className="main-top-bar-batch-delete"
                          onClick={onDeleteSelected}
                        >批量删除</button>
                      )
                    }
                  </div>
                )
                : topbar
            }
          </div>
          {view_id !== 'coverflow' && (
            <LibraryViewActions
              multi_select={multi_select}
              on_toggle_multi_select={toggle_multi_select}
              on_select_all={() => onSelect(items.map(item => item.id))}
            />
          )}
        </div>
      </section>
      {
        loading ? <Spinner /> : (
          <div
            className="items-view"
            onClick={event => {
              if (view_id === 'coverflow') {
                return
              }
              const target = event.target as Element
              if (target.closest('.library-grid-item, .library-list-item, .library-view-menu, .library-item-menu, button')) {
                return
              }
              onSelect([])
              setMultiSelect(false)
            }}
          >
            <Library
              items={items}
              quick_tags={quick_tags}
              selected_id_list={selected}
              view_id={view_id}
              multi_select={multi_select}
              onClickCover={onClickCover}
              onSelectOnly={select_only}
              onToggleSelect={toggle_select}
              onSelectMany={select_many}
              onRenameItem={onRenameItem}
              onSetupBookTexture={onSetupBookTexture}
              onSetViewed={onSetViewed}
              onDeleteItem={onDeleteItem}
              onOpenRelatedItems={onOpenRelatedItems}
              onOpenGalleryItems={onOpenGalleryItems}
              onToggleItemTag={onToggleItemTag}
              onReachEnd={onReachEnd}
              onReachStart={onReachStart}
              restore_anchor={restore_anchor}
              on_anchor_restored={on_anchor_restored}
              onPrepareItemMenu={prepare_item_menu}
            />
          </div>
        )
      }
    </main>
  )
}

type QueryViewsState = ReturnType<typeof useQueryViews>

function usePaneListing(shared: SharedWorkspace) {
  const { pane } = useContext(PaneContext)!
  const { route } = pane
  const { query_views, policy, workspace } = shared
  const pagePath = route.manga_item_id ? buildBasePath(route.base) + (pane.path.match(/\?.*$/)?.[0] ?? '') : pane.path
  const { controls } = workspace
  const [scroll_to_bottom_signal] = useState(() => Signal())
  const scrollRoot = useRef<HTMLDivElement>(null)
  const location = useMemo(() => ({
    pathname: pagePath.split('?')[0], search: pagePath.match(/\?.*$/)?.[0] ?? '',
  }), [pagePath])
  const navigate = useCallback<Navigation>((target, options) => {
    const path = typeof target === 'string' ? target : target.pathname + target.search
    controls.open(pane.id, path, options?.replace, options?.state ? pane.path : undefined)
  }, [pane.id, pane.path, controls])

  const [selected_ids, setSelectedID] = useState<ItemID[]>([])
  const [subview_selected_items, setSubviewSelectedItems] = useState<Item[]>([])
  const subview_selected_items_update_ref = useRef<
    ((new_items: Pick<ContentItemView, 'id' | 'tags'>[]) => Promise<boolean>) | null
  >(null)
  const { views, updateViewListing, updateViewMode } = query_views
  const { content_filter, content_policy_ready } = policy
  const [limit] = useState(DEFAULT_LISTING_LIMIT)

  const active_view_id = route.base.kind === 'query'
    ? route.base.view_id
    : null
  const active_view = useMemo(() => (
    views.find(view => view.id === active_view_id)
  ), [views, active_view_id])
  const route_kind = route.base.kind
  const document_id = route.base.kind === 'document' ? route.base.item_id : null
  const rank_value = route.base.kind === 'rank' ? route.base.rank : null
  const tag_manager_tag_id = route.base.kind === 'tags' ? route.base.tag_id : null
  const active_query = useMemo<FrameQuery>(() => {
    if (document_id !== null) return { kind: 'document', item_id: document_id }
    if (route_kind === 'home') {
      return { kind: 'home' }
    }
    if (route_kind === 'viewed') {
      return { kind: 'viewed' }
    }
    if (route_kind === 'rank' && rank_value !== null) {
      return { kind: 'rank', rank: rank_value }
    }
    if (route_kind === 'tags') {
      return { kind: 'tags', tag_id: tag_manager_tag_id }
    }
    if (route_kind === 'bulk_transform') {
      return { kind: 'bulk_transform' }
    }
    if (route_kind === 'import') {
      return { kind: 'import' }
    }
    if (route_kind === 'blobs_clean') {
      return { kind: 'blobs_clean' }
    }
    if (route_kind === 'component_playground') {
      return { kind: 'component_playground' }
    }
    // 偏好设置不在 FrameQuery 中，页面按 route.base.kind 单独渲染；
    // 这里的 listing 仅作为占位，列表加载与锚点逻辑都会跳过该路由。
    return { kind: 'listing' }
  }, [document_id, rank_value, route_kind, tag_manager_tag_id])
  const active_base_path = buildBasePath(route.base)
  const is_query_tab_page = (
    active_view !== undefined
    && route.related_item_id === null
    && (route.gallery_item_id ?? null) === null
  )
  const transient_view_controls = useLibraryViewControls(location.pathname)
  const query_tab_view_id = is_query_tab_page
    ? parseLibraryViewId(
        active_view.view_mode,
        LIBRARY_VIEW_IDS,
        DEFAULT_LIBRARY_VIEW_ID,
      )
    : null
  const set_library_view_id = (next_view_id: LibraryViewId) => {
    if (is_query_tab_page) {
      void updateViewMode(active_view.id, next_view_id).catch(error => {
        console.warn('保存查询视图模式失败', error)
      })
      return
    }
    transient_view_controls.setViewId(next_view_id)
  }
  const library_view_controls = {
    ...transient_view_controls,
    view_id: query_tab_view_id ?? transient_view_controls.view_id,
    setViewId: set_library_view_id,
  }
  const related_item_id = route.related_item_id
  const gallery_item_id = route.gallery_item_id ?? null
  useEffect(() => {
    setSubviewSelectedItems([])
  }, [active_query.kind, gallery_item_id, related_item_id])
  const openRelatedItems = useCallback((item: Item) => {
    navigate(buildRelatedItemsPath(active_base_path, item.id, location.search), {
      state: { from_related_items: true },
    })
  }, [active_base_path, location.search, navigate])
  const closeSubview = useCallback(() => {
    navigate(pane.back ?? active_base_path + location.search, { replace: true })
  }, [active_base_path, location.search, pane.back, navigate])
  const openGalleryItems = useCallback((item: Item) => {
    navigate(buildGalleryItemsPath(active_base_path, item.id, location.search), {
      state: { from_gallery_items: true },
    })
  }, [active_base_path, location.search, navigate])

  const [
    {
      sort_by,
      desc,
      filter_groups: listing_filter_groups,
      listing_data,
    },
    listing_bar,
  ] = useListing({
    persist_default: false,
    value: active_view?.listing,
    onChange: active_view && (data => void updateViewListing(active_view, data)),
  })
  useLayoutEffect(() => {
    workspace.listings.set(pane.id, listing_data)
  }, [listing_data, pane.id, workspace.listings])
  const filter_groups = useMemo(() => {
    if (route_kind === 'tags') {
      return tag_manager_tag_id === null
        ? []
        : withContentPolicyFilter(
            buildTagManagerFilterGroups(tag_manager_tag_id),
            content_filter,
          )
    }
    return withContentPolicyFilter(listing_filter_groups, content_filter)
  }, [
    content_filter,
    listing_filter_groups,
    route_kind,
    tag_manager_tag_id,
  ])

  const listing_anchor_enabled = (
    (
      active_query.kind === 'listing'
      || (active_query.kind === 'tags' && active_query.tag_id !== null)
    )
    && route_kind !== 'preferences'
    && related_item_id === null
    && gallery_item_id === null
  )
  const listing_anchor_signature = useMemo(() => JSON.stringify({
    pane: pane.id,
    pathname: location.pathname,
    search: location.search,
    view: library_view_controls.view_id,
    sort_by,
    desc,
    filter_groups,
    related_item_id,
    gallery_item_id,
  }), [
    desc,
    filter_groups,
    gallery_item_id,
    library_view_controls.view_id,
    pane.id,
    location.pathname,
    location.search,
    related_item_id,
    sort_by,
  ])
  const listing_anchor_generation = get_listing_anchor_generation(pane.id)

  const listing_ready = active_view_id === null || active_view !== undefined
  useLayoutEffect(() => {
    if (scrollRoot.current) scrollRoot.current.scrollTop = 0
  }, [listing_anchor_signature])

  useEffect(() => {
    setSelectedID([])
  }, [active_query, active_view_id, desc, gallery_item_id, filter_groups, limit, related_item_id, sort_by])

  const [is_loading, setLoading] = useState(true)
  const [items, setItems] = useItemWindow()
  const replaceWindow = useCallback((rows: Item[]) => {
    const visible = new Set(rows.map(row => row.id))
    setItems(rows)
    setSelectedID(ids => ids.every(id => visible.has(id)) ? ids : ids.filter(id => visible.has(id)))
  }, [setItems])
  useEffect(() => subscribe_item_deletions(deleted_item_ids => {
    const deleted_ids = new Set(deleted_item_ids)
    setItems(current => current.filter(item => !deleted_ids.has(item.id)))
    setSelectedID(current => current.filter(id => !deleted_ids.has(id)))
  }), [setItems])
  const [has_more_after, setHasMoreAfter] = useState(false)
  const [has_more_before, setHasMoreBefore] = useState(false)
  const [pending_anchor_restore, setPendingAnchorRestore] = useState<ListingAnchor | null>(null)
  const loading_ref = useRef(false)
  const loading_older_ref = useRef(false)
  const listing_request_id_ref = useRef(0)
  // Which listing signature produced the `items` currently rendered. A route
  // change updates the signature immediately but the previous items stay in
  // the DOM until the next listing request finishes; without this guard that
  // transition can save the old list's anchor (e.g. row 228 from another
  // query) under the new query's signature.
  const items_listing_signature_ref = useRef<string | null>(null)
  const refreshItems = useCallback(async () => {
    if (route_kind === 'preferences') {
      loading_ref.current = false
      loading_older_ref.current = false
      setLoading(false)
      return
    }
    if (!listing_ready || !content_policy_ready) {
      return
    }
    if (related_item_id !== null || gallery_item_id !== null) {
      loading_ref.current = false
      setLoading(false)
      return
    }
    if (
      active_query.kind === 'home'
      || active_query.kind === 'viewed'
      || active_query.kind === 'document'
      || active_query.kind === 'blobs_clean'
      || active_query.kind === 'component_playground'
    ) {
      loading_ref.current = false
      setLoading(false)
      return
    }
    if (active_query.kind === 'tags' && active_query.tag_id === null) {
      loading_ref.current = false
      setLoading(false)
      items_listing_signature_ref.current = null
      setItems([])
      return
    }
    if (active_query.kind === 'bulk_transform') {
      loading_ref.current = false
      setLoading(false)
      return
    }
    if (active_query.kind === 'import') {
      loading_ref.current = false
      setLoading(false)
      return
    }
    if (loading_ref.current) {
      return
    }

    const request_id = ++listing_request_id_ref.current
    loading_ref.current = true
    const restoringPage = items_listing_signature_ref.current !== listing_anchor_signature
    if (restoringPage) setLoading(true)
    setPendingAnchorRestore(null)

    try {
      if (active_query.kind === 'rank') {
        const new_raw_items = await rankItems(active_query.rank, content_filter)
        if (request_id !== listing_request_id_ref.current) {
          return
        }
        items_listing_signature_ref.current = listing_anchor_signature
        replaceWindow(new_raw_items)
        setHasMoreBefore(false)
        setHasMoreAfter(false)
        return
      }

      if (listing_anchor_enabled) {
        const anchor = load_listing_anchor(listing_anchor_signature)
        if (anchor !== null) {
          try {
            const [anchor_item, match_items, before_raw_items, after_raw_items] = await Promise.all([
              requestAction('getItem', { item_id: anchor.item_id }),
              requestAction('filterList', {
                ids: [anchor.item_id],
                filter_groups,
              }),
              requestAction('listingItemAdvanced', {
                after_id: anchor.item_id,
                filter_groups,
                sort_by,
                desc: !desc,
                limit: LISTING_BACKWARD_LIMIT,
              }),
              requestAction('listingItemAdvanced', {
                after_id: anchor.item_id,
                filter_groups,
                sort_by,
                desc,
                limit,
              }),
            ])
            if (request_id !== listing_request_id_ref.current) {
              return
            }
            if (match_items.length === 0) {
              save_listing_anchor(listing_anchor_signature, null)
            } else {
              items_listing_signature_ref.current = listing_anchor_signature
              replaceWindow([
                ...before_raw_items.reverse(),
                anchor_item,
                ...after_raw_items,
              ])
              setHasMoreBefore(before_raw_items.length === LISTING_BACKWARD_LIMIT)
              setHasMoreAfter(after_raw_items.length === limit)
              setPendingAnchorRestore(anchor)
              if (library_view_controls.view_id === 'coverflow') {
                if (restoringPage) setSelectedID([anchor.item_id])
                setPendingAnchorRestore(null)
              }
              return
            }
          } catch (anchor_error) {
            console.warn('恢复查询浏览位置失败', anchor_error)
            save_listing_anchor(listing_anchor_signature, null)
            if (request_id !== listing_request_id_ref.current) {
              return
            }
          }
        }
      }

      const new_raw_items = await requestAction('listingItemAdvanced', {
        after_id: undefined,
        filter_groups,
        sort_by,
        desc,
        limit,
      })
      if (request_id !== listing_request_id_ref.current) {
        return
      }
      items_listing_signature_ref.current = listing_anchor_signature
      replaceWindow(new_raw_items)
      setHasMoreBefore(false)
      setHasMoreAfter(new_raw_items.length === limit)
    } catch (error) {
      console.error('加载列表失败', error)
    } finally {
      if (request_id === listing_request_id_ref.current) {
        setLoading(false)
        loading_ref.current = false
      }
    }
  }, [
    active_query,
    content_filter,
    content_policy_ready,
    desc,
    filter_groups,
    gallery_item_id,
    library_view_controls.view_id,
    limit,
    listing_anchor_enabled,
    listing_anchor_signature,
    listing_ready,
    related_item_id,
    replaceWindow,
    route_kind,
    setItems,
    sort_by,
  ])

  useEffect(() => changes.subscribe((next, previous) => {
    if (next.items === previous.items || (!listing_anchor_enabled && active_query.kind !== 'rank')) return
    loading_ref.current = false
    void refreshItems()
  }), [active_query.kind, listing_anchor_enabled, refreshItems])

  useEffect(() => {
    listing_request_id_ref.current += 1
    loading_ref.current = false
    loading_older_ref.current = false
    items_listing_signature_ref.current = null
    setPendingAnchorRestore(null)
  }, [active_query, active_view_id, desc, filter_groups, limit, sort_by])

  useEffect(() => {
    const handler = () => {
      if (
        !listing_ready
        || !content_policy_ready
        || loading_ref.current
        || loading_older_ref.current
      ) {
        return
      }
      if (!has_more_after) {
        return
      }
      if (related_item_id !== null || gallery_item_id !== null) {
        return
      }
      if (
        route_kind === 'preferences' ||
        active_query.kind === 'rank' ||
        active_query.kind === 'document' ||
        active_query.kind === 'home' ||
        active_query.kind === 'viewed' ||
        active_query.kind === 'bulk_transform' ||
        active_query.kind === 'import' ||
        active_query.kind === 'blobs_clean' ||
        active_query.kind === 'component_playground' ||
        (active_query.kind === 'tags' && active_query.tag_id === null)
      ) {
        return
      }
      if (items.length === 0) {
        return
      }

      loading_ref.current = true

      const request_id = listing_request_id_ref.current
      const last_item = items[items.length - 1]

      requestAction('listingItemAdvanced', {
        after_id: last_item.id,
        filter_groups,
        sort_by,
        desc,
        limit,
      }).then((new_raw_items) => {
        if (request_id !== listing_request_id_ref.current) {
          return
        }
        setItems(prev_items => [...prev_items, ...new_raw_items])
        setHasMoreAfter(new_raw_items.length === limit)
      }).catch(error => console.warn('追加列表失败', error)).finally(() => {
        setTimeout(() => {
          if (request_id === listing_request_id_ref.current) {
            loading_ref.current = false
          }
        }, APPEND_LOADING_DELAY_MS)
      })
    }
    scroll_to_bottom_signal.receive(handler)
    return () => {
      scroll_to_bottom_signal.cancelReceive(handler)
    }
  }, [active_query, content_policy_ready, desc, filter_groups, gallery_item_id, has_more_after, items, limit, listing_ready, related_item_id, route_kind, scroll_to_bottom_signal, setItems, sort_by])

  const load_previous_page = useCallback(async () => {
    if (
      !listing_anchor_enabled
      || !has_more_before
      || loading_ref.current
      || loading_older_ref.current
      || items.length === 0
    ) {
      return
    }
    loading_older_ref.current = true
    const request_id = listing_request_id_ref.current
    const first_item = items[0]
    const first_element = scrollRoot.current?.querySelector<HTMLElement>(
      `[data-library-item-id="${first_item.id}"]`,
    ) ?? null
    const first_offset = first_element?.getBoundingClientRect().top ?? null
    try {
      const previous_raw_items = await requestAction('listingItemAdvanced', {
        after_id: first_item.id,
        filter_groups,
        sort_by,
        desc: !desc,
        limit: LISTING_BACKWARD_LIMIT,
      })
      if (request_id !== listing_request_id_ref.current) {
        return
      }
      setHasMoreBefore(previous_raw_items.length === LISTING_BACKWARD_LIMIT)
      if (previous_raw_items.length === 0) {
        return
      }
      setItems(current => {
        if (current[0]?.id !== first_item.id) {
          return current
        }
        return [...previous_raw_items.reverse(), ...current]
      })
      // If the user kept scrolling (or inertial scrolling carried them away)
      // while the request was in flight, the pre-request anchor is stale.
      // Re-pinning to it would continuously fight the user's scroll.
      const anchor_is_still_at_start = (
        first_offset !== null
        && first_element !== null
        && first_element.isConnected
        && Math.abs(first_element.getBoundingClientRect().top - first_offset) <= 0.5
      )
      // Grid preserves the viewport across its placeholder-to-measured-row
      // commit itself. Restoring the pre-request anchor here as well would
      // create a second scroll writer during upward loading.
      if (
        anchor_is_still_at_start
        && library_view_controls.view_id !== 'grid'
        && library_view_controls.view_id !== 'coverflow'
      ) {
        setPendingAnchorRestore({
          item_id: first_item.id,
          offset: first_offset,
        })
      }
    } catch (error) {
      console.error('加载前面的项目失败', error)
    } finally {
      loading_older_ref.current = false
    }
  }, [
    desc,
    filter_groups,
    has_more_before,
    items,
    library_view_controls.view_id,
    listing_anchor_enabled,
    setItems,
    sort_by,
  ])

  useEffect(() => {
    if (!has_more_before) {
      return
    }
    function on_scroll(event: Event) {
      if (pending_anchor_restore !== null) {
        return
      }
      const target = event.target
      let near_top = false
      if (target === document) {
        near_top = window.scrollY <= window.innerHeight * 2
      } else if (target instanceof HTMLElement) {
        // Start loading before the user reaches the very top, using the
        // scroll container's own viewport height rather than a fixed pixel
        // threshold.
        near_top = target.scrollTop <= target.offsetHeight * 2
          && target.querySelector('.library-view') !== null
      }
      if (!near_top) {
        return
      }
      if (loading_ref.current || loading_older_ref.current) {
        return
      }
      void load_previous_page()
    }
    const root = scrollRoot.current
    root?.addEventListener('scroll', on_scroll, {
      capture: true,
      passive: true,
    })
    return () => {
      root?.removeEventListener('scroll', on_scroll, { capture: true })
    }
  }, [has_more_before, load_previous_page, pending_anchor_restore])

  const capture_listing_anchor = useCallback(() => {
    const root = scrollRoot.current
    if (!listing_anchor_enabled || !root) {
      return
    }
    if (get_listing_anchor_generation(pane.id) !== listing_anchor_generation) {
      return
    }
    if (items_listing_signature_ref.current !== listing_anchor_signature) {
      return
    }
    if (library_view_controls.view_id === 'coverflow') {
      const active = root.querySelector<HTMLElement>(
        '.coverflow-strip-item.is-active',
      )
      const active_id = Number(active?.dataset.coverflowItem)
      if (Number.isFinite(active_id) && active_id > 0) {
        save_listing_anchor(listing_anchor_signature, {
          item_id: active_id as ItemID,
          offset: 0,
        })
      }
      return
    }

    const candidates = Array.from(
      root.querySelectorAll<HTMLElement>(
        '.library-view [data-library-item-id]',
      ),
    ).map(element => {
      const rect = element.getBoundingClientRect()
      let clip_top = 0
      let clip_bottom = window.innerHeight
      for (
        let ancestor = element.parentElement;
        ancestor !== null;
        ancestor = ancestor.parentElement
      ) {
        const overflow_y = window.getComputedStyle(ancestor).overflowY
        if (
          overflow_y === 'auto'
          || overflow_y === 'scroll'
          || overflow_y === 'hidden'
          || overflow_y === 'clip'
        ) {
          const clip = ancestor.getBoundingClientRect()
          clip_top = Math.max(clip_top, clip.top)
          clip_bottom = Math.min(clip_bottom, clip.bottom)
        }
      }
      return {
        element,
        item_id: Number(element.dataset.libraryItemId),
        top: rect.top,
        left: rect.left,
        bottom: rect.bottom,
        clip_top,
        clip_bottom,
      }
    }).filter(candidate => (
      Number.isFinite(candidate.item_id)
      && candidate.bottom > candidate.clip_top
      && candidate.top < candidate.clip_bottom
    )).sort((a, b) => a.top - b.top || a.left - b.left || a.item_id - b.item_id)
    const anchor = candidates[0]
    if (anchor === undefined) {
      return
    }
    const anchor_row = anchor.element.closest<HTMLElement>('.library-grid-row')
    const anchor_column = anchor_row === null
      ? -1
      : Array.from(anchor_row.children).indexOf(anchor.element)
    save_listing_anchor(listing_anchor_signature, {
      item_id: anchor.item_id as ItemID,
      offset: anchor.top,
      ...(anchor_column === -1 ? {} : { column_index: anchor_column }),
    })
  }, [
    library_view_controls.view_id,
    listing_anchor_enabled,
    listing_anchor_generation,
    listing_anchor_signature,
    pane.id,
  ])

  useEffect(() => {
    if (!listing_anchor_enabled) {
      return
    }
    let animation_frame: number | null = null
    function schedule_capture() {
      if (animation_frame !== null) {
        return
      }
      animation_frame = window.requestAnimationFrame(() => {
        animation_frame = null
        capture_listing_anchor()
      })
    }
    const root = scrollRoot.current
    const observer = new ResizeObserver(schedule_capture)
    if (root) observer.observe(root)
    root?.addEventListener('scroll', schedule_capture, {
      capture: true,
      passive: true,
    })
    window.addEventListener('resize', schedule_capture)
    window.addEventListener('pagehide', capture_listing_anchor)
    return () => {
      observer.disconnect()
      root?.removeEventListener('scroll', schedule_capture, { capture: true })
      window.removeEventListener('resize', schedule_capture)
      window.removeEventListener('pagehide', capture_listing_anchor)
      if (animation_frame !== null) {
        window.cancelAnimationFrame(animation_frame)
      }
    }
  }, [capture_listing_anchor, listing_anchor_enabled])

  useEffect(() => {
    if (!listing_anchor_enabled || pending_anchor_restore !== null) {
      return
    }
    const frame = window.requestAnimationFrame(capture_listing_anchor)
    return () => window.cancelAnimationFrame(frame)
  }, [
    capture_listing_anchor,
    listing_anchor_enabled,
    pending_anchor_restore,
    selected_ids,
    items,
    library_view_controls.view_id,
  ])

  useEffect(() => {
    if (listing_ready) {
      refreshItems()
    }
  }, [listing_ready, refreshItems])

  const selected_items = useMemo(() => {
    return items.filter(item => {
      return selected_ids.includes(item.id)
    })
  }, [items, selected_ids])
  const active_selected_items = (
    related_item_id !== null
    || gallery_item_id !== null
    || active_query.kind === 'import'
      ? subview_selected_items
      : selected_items
  )

  return {
    pane, scrollRoot, scroll_to_bottom_signal, navigate, active_query,
    selected_ids, active_selected_items, setSelectedID, subview_selected_items_update_ref, setSubviewSelectedItems,
    items, listing_bar, library_view_controls, pending_anchor_restore, setPendingAnchorRestore,
    gallery_item_id, related_item_id, openGalleryItems, openRelatedItems, closeSubview,
    load_previous_page, is_loading, refreshItems,
  }
}

function useImportIntake(workspace: Workspace, blocked: boolean) {
  const { controls, layout } = workspace
  const importId = layout.panes.find(p => p.path === '/import')?.id
  const [drops, setDrops] = useState<ImportDropPayload[]>([])
  const consume = useCallback(() => setDrops(queue => queue.slice(1)), [])
  const [import_drag_option_id, setImportDragOptionId] = useState<ItemID | null>(null)
  const paste_sequence_ref = useRef(0)

  useEffect(() => {
    if (blocked) return
    const internal_drag_transfers = new WeakSet<DataTransfer>()
    const PASTE_POSITION_STEP_PX = 24
    let drag_hover_clear_timer: number | null = null

    function is_editable_paste_target(target: EventTarget | null) {
      if (target instanceof HTMLElement) {
        if (target.isContentEditable) {
          return true
        }
        if (target.closest('input, textarea, select') !== null) {
          return true
        }
      }
      const active = document.activeElement
      return active instanceof HTMLElement && (
        active.isContentEditable
        || active.closest('input, textarea, select') !== null
      )
    }

    function drag_kind_for(data_transfer: DataTransfer | null) {
      if (
        data_transfer === null
        || internal_drag_transfers.has(data_transfer)
        || has_item_drag_data(data_transfer)
      ) {
        return null
      }
      return get_import_drag_kind(data_transfer)
    }

    function option_id_from_drag_event(event: DragEvent): ItemID | null {
      const option_target = event.target instanceof Element
        ? event.target.closest<HTMLElement>('[data-import-option-id]')
        : null
      const option_id_text = option_target?.dataset.importOptionId
      if (option_id_text === undefined) {
        return null
      }
      const option_id = Number(option_id_text)
      return Number.isSafeInteger(option_id) && option_id > 0
        ? option_id as ItemID
        : null
    }

    function clear_drag_hover_timer() {
      if (drag_hover_clear_timer !== null) {
        window.clearTimeout(drag_hover_clear_timer)
        drag_hover_clear_timer = null
      }
    }

    function handle_drag_start(event: DragEvent) {
      if (event.dataTransfer !== null) {
        internal_drag_transfers.add(event.dataTransfer)
      }
    }

    function prevent_default(event: DragEvent) {
      if (drag_kind_for(event.dataTransfer) === null) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      if (event.dataTransfer !== null) {
        event.dataTransfer.dropEffect = 'copy'
      }
      clear_drag_hover_timer()
      if (importId) {
        const option_id = option_id_from_drag_event(event)
        setImportDragOptionId(current => current === option_id ? current : option_id)
        if (option_id !== null) {
          // Some platforms do not deliver dragleave when a drag is canceled.
          drag_hover_clear_timer = window.setTimeout(() => {
            drag_hover_clear_timer = null
            setImportDragOptionId(null)
          }, 800)
        }
      }
    }

    function handle_drag_leave(event: DragEvent) {
      if (event.relatedTarget === null) {
        clear_drag_hover_timer()
        setImportDragOptionId(null)
      }
    }

    function handle_drop(event: DragEvent) {
      clear_drag_hover_timer()
      setImportDragOptionId(null)
      if (event.dataTransfer === null) {
        return
      }
      const drag_kind = drag_kind_for(event.dataTransfer)
      if (drag_kind === null) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      const option_id = option_id_from_drag_event(event)
      const point = { x: event.clientX, y: event.clientY }
      const dropped = drag_kind === 'files'
        ? collect_import_drop(event.dataTransfer, point, option_id)
        : Promise.resolve(
            collect_import_image_drag(event.dataTransfer, point, option_id),
          )
      dropped.then(payload => {
        if (controls.importFiles()) setDrops(queue => [...queue, payload])
      }).catch(error => {
        console.error('读取拖入文件失败', error)
        void appAlert('读取拖入文件失败')
      })
    }

    function handle_paste(event: ClipboardEvent) {
      if (event.clipboardData === null || is_editable_paste_target(event.target)) {
        return
      }
      if (!has_import_clipboard_file(event.clipboardData)) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      const offset = (paste_sequence_ref.current % 8) * PASTE_POSITION_STEP_PX
      paste_sequence_ref.current += 1
      const point = {
        x: window.innerWidth / 2 + offset,
        y: window.innerHeight / 2 + offset,
      }
      const pasted = collect_import_drop(event.clipboardData, point)
      pasted.then(payload => {
        if (controls.importFiles()) setDrops(queue => [...queue, payload])
      }).catch(error => {
        console.error('读取粘贴文件失败', error)
        void appAlert('读取粘贴文件失败')
      })
    }

    window.addEventListener('dragstart', handle_drag_start, true)
    window.addEventListener('dragenter', prevent_default, true)
    window.addEventListener('dragover', prevent_default, true)
    window.addEventListener('dragleave', handle_drag_leave, true)
    window.addEventListener('drop', handle_drop, true)
    window.addEventListener('paste', handle_paste, true)
    return () => {
      clear_drag_hover_timer()
      window.removeEventListener('dragstart', handle_drag_start, true)
      window.removeEventListener('dragenter', prevent_default, true)
      window.removeEventListener('dragover', prevent_default, true)
      window.removeEventListener('dragleave', handle_drag_leave, true)
      window.removeEventListener('drop', handle_drop, true)
      window.removeEventListener('paste', handle_paste, true)
    }
  }, [blocked, controls, importId])

  return { pending_import_drop: drops[0] ?? null, import_drag_option_id, consume }
}

type SharedWorkspace = {
  workspace: Workspace
  query_views: QueryViewsState
  documents: ReturnType<typeof useDocuments>
  policy: ReturnType<typeof useContentPolicy>
  quick: ReturnType<typeof useQuickTags>
  intake: ReturnType<typeof useImportIntake>
  setImageDetail(detail: Detail): void
  showReader(pane: Pane, id: ItemID): void
  setBookTextureItem(item: Item): void
  fullscreen: boolean
}

function usePaneActions(shared: SharedWorkspace, listing: ReturnType<typeof usePaneListing>) {
  const { documents, query_views: { flushViewSave, updateSidebarOptions }, setImageDetail, showReader } = shared
  const { reveal: revealDocument } = documents
  const {
    active_query, pane, gallery_item_id, related_item_id, subview_selected_items_update_ref,
    navigate, items, selected_ids, active_selected_items,
  } = listing

  const setItemViewed = useCallback(async (item: Item, viewed_at: number | null) => {
    try {
      if (viewed_at === null) {
        await requestAction('setItemViewed', { item_id: item.id, viewed: false })
      } else {
        await requestAction('setItemViewed', {
          item_id: item.id,
          viewed: true,
          viewed_at,
        })
      }
    } catch (error) {
      console.error('设定已读失败', error)
      await appAlert('设定已读失败')
    }
  }, [])

  const updateItemsTags = useCallback(async (
    new_items: Pick<ContentItemView, 'id' | 'tags'>[],
    sources: Item[] = items,
  ): Promise<boolean> => {
    const byId = new Map(sources.map(row => [row.id, row]))
    try {
      for (const item of new_items) {
        const new_tags = [...new Set(item_tag_ids(item))]
        await requestAction('updateItem', {
          id: item.id,
          data: { tags: new_tags },
        }, byId.get(item.id))
      }
      return true
    } catch (error) {
      console.error('更新标签失败', error)
      await appAlert('更新标签失败')
      return false
    }
  }, [items])

  const toggleItemTag = useCallback(async (item: Item, tag: Tag) => {
    const tags = item_tag_ids(item).includes(tag.id)
      ? item_tag_ids(item).filter(id => id !== tag.id)
      : [...new Set([...item_tag_ids(item), tag.id])]
    await updateItemsTags([{ id: item.id, tags }], [item])
  }, [updateItemsTags])

  const updateSidebarItems = useCallback((
    new_items: Pick<ContentItemView, 'id' | 'tags'>[],
  ) => {
    if (
      related_item_id !== null
      || gallery_item_id !== null
      || active_query.kind === 'import'
    ) {
      const update = subview_selected_items_update_ref.current
      if (update !== null) {
        return update(new_items)
      }
      return Promise.resolve(false)
    }
    return updateItemsTags(new_items)
  }, [active_query.kind, gallery_item_id, related_item_id, subview_selected_items_update_ref, updateItemsTags])

  const render_coverflow_tag_editor = (active_item: Item) => (
    <SelectedItemsTagEditor
      selected_items={getCoverFlowTagEditorItems(active_selected_items, active_item)}
      onItemsUpdate={updateSidebarItems}
      view_id="coverflow"
      embedded
    />
  )

  const openDocument = useCallback((id: ItemID) => {
    flushViewSave()
    navigate(buildDocumentPath(id))
  }, [flushViewSave, navigate])

  const openItemCover = useCallback((item: Item, event: CoverClickEvent) => {
    if (item.role === 'doc') return openDocument(item.id)
    if (item.role === 'dir') {
      void updateSidebarOptions({ documents_collapsed: false })
      return revealDocument(item.id)
    }
    const { from, thumbBlobUrl } = event
    if (item.role === 'entity') {
      const allow_tags = [
        'type/artistcg',
        'type/doujinshi',
        'type/manga',
      ].map(tag => requestAction('getTagIfNoexistsWillCreateIt', tag))
      Promise.all(allow_tags).then(tags => {
        for (const tag of tags) {
          if (item_tag_ids(item).includes(tag.id)) {
            showReader(pane, item.id)
            return
          }
        }
      })
      return
    }
    if (item.blob_id === null || item.blob === null) {
      return
    }
    const { width, height } = item.blob
    if (width === null || height === null || width <= 0 || height <= 0) {
      return
    }
    setImageDetail(prepareDetail({
      from,
      thumb: thumbBlobUrl,
      src: blobUrl(item.blob_id),
      height,
      width,
    }))
  }, [pane, showReader, setImageDetail, openDocument, revealDocument, updateSidebarOptions])

  const deleteSelectedItems = useCallback(async () => {
    const roots = getSelectedRootItems(items, selected_ids).filter(item =>
      !isDocumentRole(item.role) || !documents.tree?.path(item.id).slice(0, -1).some(node => selected_ids.includes(node.id)),
    )
    if (roots.length === 0) {
      return
    }

    const message = roots.some(hasChildItems)
      ? '选中的项目中含有子项目，删除会删掉所有的子项目，你确定吗？'
      : `确定删除选中的 ${selected_ids.length} 个项目吗？`

    const confirmed = await appConfirm(message, {
      title: '批量删除',
      confirmLabel: '删除',
      tone: 'danger',
    })
    if (!confirmed) {
      return
    }

    try {
      for (const item of roots) {
        await requestAction('deleteItemRecursive', item.id)
      }
    } catch (error) {
      console.error('批量删除失败', error)
      await appAlert('批量删除失败')
    }

  }, [documents.tree, items, selected_ids])

  return { setItemViewed, toggleItemTag, updateSidebarItems, render_coverflow_tag_editor, openItemCover, deleteSelectedItems }
}

async function deleteItem(item: Pick<Item, 'id'>) {
  try {
    await requestAction('deleteItemRecursive', item.id)
  } catch {
    await appAlert('删除失败')
  }
}

async function renameItem(item: Item | DocumentNode, raw_title: string) {
  const title = raw_title.trim()
  if (!title || title === item.title) return
  try {
    await requestAction('updateItem', { id: item.id, data: { title } })
  } catch {
    await appAlert('重新命名失败')
  }
}

function WorkspaceSidebar({ shared }: { shared: SharedWorkspace }) {
  const { query_views, policy, workspace, documents } = shared
  const { views, sidebar_options, addView, deleteView, updateSidebarOptions, flushViewSave } = query_views
  const { layout, controls } = workspace
  const pane = layout.panes.find(p => p.id === layout.active)!
  const { route } = pane
  const { base, related_item_id, gallery_item_id = null } = route
  const active_view_id = base.kind === 'query' ? base.view_id : null
  const document_id = base.kind === 'document' ? base.item_id : null
  const on_preferences = base.kind === 'preferences'
  const on_component_playground = base.kind === 'component_playground'
  const active_query: FrameQuery = base.kind === 'query' || on_preferences
    ? { kind: 'listing' }
    : base
  const navigate = (path: string) => {
    if (controls.open(pane.id, path, true) === 'navigated') {
      reset_listing_anchors_for_pane(pane.id)
    }
  }
  const currentListing = () => workspace.listings.get(pane.id) ?? DEFAULT_LISTING_DATA
  useEffect(() => subscribe_item_deletions(ids => {
    const removed = new Set(ids)
    void updateSidebarOptions(current => ({
      document_expanded_ids: current.document_expanded_ids.filter(id => !removed.has(id)),
    }))
  }), [updateSidebarOptions])

  function selectQueryView(view_id: ItemID) {
    if (
      view_id === active_view_id &&
      active_query.kind === 'listing' &&
      related_item_id === null &&
      gallery_item_id === null
    ) {
      return
    }

    flushViewSave()

    const view = views.find(item => item.id === view_id)
    if (view === undefined) {
      return
    }
    navigate(buildQueryViewPath(view.id))
  }

  async function addQueryView(raw_name: string) {
    const name = raw_name.trim()
    if (name === '') {
      return
    }

    flushViewSave()

    try {
      const view = await addView(name, currentListing())
      navigate(buildQueryViewPath(view.id))
    } catch (error) {
      console.error('创建查询失败', error)
      await appAlert('创建查询失败')
    }
  }

  async function deleteQueryView(view: QueryView) {
    try {
      await deleteView(view.id, currentListing())
    } catch (error) {
      console.error('删除查询失败', error)
      await appAlert('删除查询失败')
    }
  }

  function selectPreferences() {
    if (
      on_preferences &&
      base.page === undefined &&
      related_item_id === null &&
      gallery_item_id === null
    ) {
      return
    }
    flushViewSave()
    navigate(buildPreferencesPath())
  }

  function selectComponentPlayground() {
    if (
      on_component_playground &&
      related_item_id === null &&
      gallery_item_id === null
    ) {
      return
    }
    flushViewSave()
    navigate(buildComponentPlaygroundPath())
  }

  const query_views_node = (
    <QueryViews
      views={views}
      active_query={active_query}
      active_view_id={active_view_id}
      loading={query_views.loading}
      collapsed={sidebar_options.query_views_collapsed}
      on_toggle_collapsed={() => {
        void updateSidebarOptions(current => ({
          query_views_collapsed: !current.query_views_collapsed,
        }))
      }}
      on_select_view={selectQueryView}
      on_select_home={() => {
        flushViewSave()
        navigate('/home')
      }}
      on_select_viewed={() => {
        if (
          active_query.kind !== 'viewed' ||
          related_item_id !== null ||
          gallery_item_id !== null
        ) {
          flushViewSave()
          navigate('/reading-corner')
        }
      }}
      on_select_rank={() => {
        if (
          active_query.kind !== 'rank' ||
          related_item_id !== null ||
          gallery_item_id !== null
        ) {
          flushViewSave()
          navigate('/rank')
        }
      }}
      on_select_tags={() => {
        if (
          route.base.kind === 'tags' &&
          route.base.tag_id === null &&
          related_item_id === null &&
          gallery_item_id === null
        ) {
          return
        }
        flushViewSave()
        navigate('/tags')
      }}
      on_select_bulk_transform={() => {
        if (active_query.kind === 'bulk_transform') {
          return
        }
        flushViewSave()
        navigate('/bulk-transform')
      }}
      on_select_import={() => {
        if (active_query.kind === 'import') {
          return
        }
        flushViewSave()
        navigate('/import')
      }}
      preferences_active={on_preferences}
      on_select_preferences={selectPreferences}
      on_add_view={addQueryView}
      on_delete_view={deleteQueryView}
      on_move_view={(sourceId, targetId) => {
        void query_views.moveView(sourceId, targetId).catch(() => appAlert('保存查询顺序失败'))
      }}
      {...(import.meta.env.DEV ? {
        component_playground_active: on_component_playground,
        on_select_component_playground: selectComponentPlayground,
      } : {})}
    />
  )

  const changeExpanded = useCallback((updater: (ids: ItemID[]) => ItemID[]) => {
    void updateSidebarOptions(current => ({ document_expanded_ids: updater(current.document_expanded_ids) }))
  }, [updateSidebarOptions])
  return (
    <PaneContext.Provider value={{ pane, active: true, split: controls.split, canSplit: controls.canSplit, busy: () => {} }}>
      <SideBarView
        query_views={query_views_node}
        documents={<DocumentSidebar documents={documents} activeId={document_id}
          collapsed={sidebar_options.documents_collapsed}
          onCollapsedChange={collapsed => void updateSidebarOptions({ documents_collapsed: collapsed })}
          expandedIds={sidebar_options.document_expanded_ids} onExpandedIdsChange={changeExpanded}
          onOpen={id => navigate(buildDocumentPath(id))} onRename={renameItem} onDelete={deleteItem} />}
        onSubmitTags={() => {}} onDeleteTags={() => {}} onUpdateTag={() => {}}
        content_policy={policy.content_policy} on_content_policy_change={policy.set_content_policy}
        content_policy_unavailable={on_preferences || ['bulk_transform', 'import', 'document', 'blobs_clean', 'component_playground'].includes(active_query.kind)}
      />
    </PaneContext.Provider>
  )
}

function PaneContent({ shared }: { shared: SharedWorkspace }) {
  const { active, pane } = useContext(PaneContext)!
  const listing = usePaneListing(shared)
  const is_preferences_page = pane.route.base.kind === 'preferences'
  const selected_playground_component = pane.route.base.kind === 'component_playground'
    ? pane.route.base.component ?? 'button'
    : 'button'
  const {
    scrollRoot, scroll_to_bottom_signal, navigate, active_query, selected_ids, active_selected_items,
    setSelectedID, subview_selected_items_update_ref, setSubviewSelectedItems,
    items, listing_bar, library_view_controls, pending_anchor_restore, setPendingAnchorRestore,
    gallery_item_id, related_item_id, openGalleryItems, openRelatedItems, closeSubview,
    load_previous_page, is_loading, refreshItems,
  } = listing
  const { setItemViewed, toggleItemTag, updateSidebarItems, render_coverflow_tag_editor,
    openItemCover, deleteSelectedItems } = usePaneActions(shared, listing)
  const { documents, setBookTextureItem, policy: { content_filter, content_policy_ready },
    query_views: { views, document_editor_options, updateDocumentFontSize },
    quick: { quick_tags, quick_tags_loading, setQuickTags },
    intake: { pending_import_drop, import_drag_option_id, consume } } = shared
  const home_refresh_key = useChanges('items')
  const open_reference = (item: Item) => {
    if (item.role === 'tag') return navigate(buildTagManagerPath(item.id))
    if (item.role === 'entity') return openGalleryItems(item)
    openItemCover(item, {
      from: { top: window.innerHeight / 2, left: window.innerWidth / 2, width: 1, height: 1 },
      thumbBlobUrl: item.cover ? blobUrl(item.cover.blob_id) : '',
    })
  }
  const rank_query_bar = active_query.kind === 'rank' ? (
    <RankQueryBar
      rank={active_query.rank}
      on_change={rank => {
        navigate({
          pathname: '/rank',
          search: `?${buildRankSearch(rank)}`,
        }, { replace: true })
      }}
    />
  ) : undefined

  const main_view_node = (
    <MainView
      items={items}
      quick_tags={quick_tags}
      selected={selected_ids}
      onToggleItemTag={toggleItemTag}
      onReachEnd={() => scroll_to_bottom_signal.trigger()}
      onReachStart={() => { void load_previous_page() }}
      restore_anchor={pending_anchor_restore}
      on_anchor_restored={() => setPendingAnchorRestore(null)}
      onOpenRelatedItems={openRelatedItems}
      onSelect={setSelectedID}
      topbar={active_query.kind === 'tags' || active_query.kind === 'blobs_clean' || active_query.kind === 'component_playground' || is_preferences_page ? null : rank_query_bar ?? listing_bar}
      loading={is_loading}
      onRenameItem={renameItem}
      onSetupBookTexture={setBookTextureItem}
      onSetViewed={setItemViewed}
      onDeleteItem={deleteItem}
      onDeleteSelected={deleteSelectedItems}
      library_view_controls={library_view_controls}
      on_refresh={refreshItems}
      onOpenGalleryItems={openGalleryItems}
      onClickCover={(event, item_id) => {
        const idx = findListByProperty(items, 'id', item_id)
        if (idx !== -1) {
          openItemCover(items[idx], event)
        }
      }}
    />
  )

  return (
    <CoverFlowTagEditorContext.Provider value={render_coverflow_tag_editor}>
      <div className="pane-scroll" ref={scrollRoot} onScroll={event => {
        const root = event.currentTarget
        if (root.scrollTop + root.clientHeight * 2 >= root.scrollHeight) scroll_to_bottom_signal.trigger()
      }}>
      {
        // 批量转换、导入、偏好设置不应用内容策略；内容策略正在刷新时也不能把整页卸载，
        // 否则页面内的筛选器、批量操作和导入白板状态会丢失。
        active_query.kind === 'document'
          ? (
            <DocumentEditor
              active={active && !shared.fullscreen}
              key={active_query.item_id}
              id={active_query.item_id}
              tree={documents.tree}
              fontSize={document_editor_options.font_size}
              onFontSizeChange={size => {
                void updateDocumentFontSize(size)
              }}
              onRename={renameItem}
            />
          )
          : !content_policy_ready
        && active_query.kind !== 'bulk_transform'
        && active_query.kind !== 'import'
        && active_query.kind !== 'blobs_clean'
        && active_query.kind !== 'component_playground'
        && !is_preferences_page
          ? <Spinner />
          : related_item_id !== null
            ? (
              <RelatedItemsView
                source_item_id={related_item_id}
                quick_tags={quick_tags}
                content_filter={content_filter}
                view_id={library_view_controls.view_id}
                on_view_change={library_view_controls.setViewId}
                on_back={closeSubview}
                on_open_item={openItemCover}
                on_rename_item={renameItem}
                on_setup_book_texture={setBookTextureItem}
                on_set_viewed={setItemViewed}
                on_delete_item={deleteItem}
                on_toggle_item_tag={toggleItemTag}
                on_open_related_items={openRelatedItems}
                on_open_gallery_items={openGalleryItems}
                on_selected_items_change={setSubviewSelectedItems}
                update_selected_items_tags_ref={subview_selected_items_update_ref}
              />
            )
          : gallery_item_id !== null
            ? (
              <GalleryItemsView
                source_item_id={gallery_item_id}
                quick_tags={quick_tags}
                view_id={library_view_controls.view_id}
                on_view_change={library_view_controls.setViewId}
                on_back={closeSubview}
                on_open_item={openItemCover}
                on_rename_item={renameItem}
                on_setup_book_texture={setBookTextureItem}
                on_set_viewed={setItemViewed}
                on_delete_item={deleteItem}
                on_toggle_item_tag={toggleItemTag}
                on_open_related_items={openRelatedItems}
                on_open_gallery_items={openGalleryItems}
                on_selected_items_change={setSubviewSelectedItems}
                update_selected_items_tags_ref={subview_selected_items_update_ref}
              />
            )
          : active_query.kind === 'blobs_clean'
            ? <BlobCleanView onOpenReference={open_reference} />
            : active_query.kind === 'component_playground' && ComponentPlayground !== null
              ? (
                <Suspense fallback={<div className="route-loading"><Spinner /></div>}>
                  <ComponentPlayground
                    selected_component={selected_playground_component}
                    on_select_component={component => {
                      navigate(buildComponentPlaygroundPath(component))
                    }}
                  />
                </Suspense>
              )
            : pane.route.base.kind === 'preferences'
              ? pane.route.base.page === 'integrity'
                ? <RepositoryIntegrityView onBack={() => navigate(buildPreferencesPath())} />
                : <PreferencesView onOpenIntegrity={() => navigate(buildRepositoryIntegrityPath())} />
            : active_query.kind === 'home'
          ? (
            <HomeView
              query_views={views}
              onOpenItem={openItemCover}
              onOpenBlobClean={() => navigate(buildBlobCleanPath())}
              refresh_key={home_refresh_key}
              content_filter={content_filter}
            />
          )
          : active_query.kind === 'viewed'
            ? (
              <ViewedView
                onOpenItem={openItemCover}
                onSetupBookTexture={setBookTextureItem}
                refresh_key={home_refresh_key}
                content_filter={content_filter}
              />
            )
            : active_query.kind === 'tags'
              ? (
                <TagManagerView
                  selected_tag_id={active_query.tag_id}
                  quick_tags={quick_tags}
                  quick_tags_loading={quick_tags_loading}
                  on_select_tag={tag_id => navigate(buildTagManagerPath(tag_id))}
                  on_quick_tags_change={setQuickTags}
                  on_tag_deleted={tag_id => {
                    setQuickTags(prev => prev.filter(tag => tag.id !== tag_id))
                    navigate(buildTagManagerPath(), { replace: true })
                  }}
                  on_results_scroll_bottom={() => scroll_to_bottom_signal.trigger()}
                >
                  {main_view_node}
                </TagManagerView>
              )
              : active_query.kind === 'bulk_transform'
                ? (
                  <BulkTransformView
                    quick_tags={quick_tags}
                  />
                )
              : active_query.kind === 'import'
                ? (
                  <ImportView
                    pending_drop={pending_import_drop}
                    dragging_option_id={import_drag_option_id}
                    on_pending_drop_consumed={consume}
                    quick_tags={quick_tags}
                    onOpenItem={openItemCover}
                    onRenameItem={renameItem}
                    onSetupBookTexture={setBookTextureItem}
                    onSetViewed={setItemViewed}
                    onOpenRelatedItems={openRelatedItems}
                    onOpenGalleryItems={openGalleryItems}
                    onToggleItemTag={toggleItemTag}
                    on_selected_items_change={setSubviewSelectedItems}
                    update_selected_items_tags_ref={subview_selected_items_update_ref}
                  />
                )
              : main_view_node
      }
      </div>
      {
        active && !shared.fullscreen && (
          active_query.kind !== 'blobs_clean'
          && active_query.kind !== 'component_playground'
          && !is_preferences_page
          && (
            active_query.kind === 'import'
            || library_view_controls.view_id === 'grid'
            || library_view_controls.view_id === 'list'
          )
        )
        && (
          <SelectedItemsTagEditor
            selected_items={active_selected_items}
            onItemsUpdate={updateSidebarItems}
            view_id={active_query.kind === 'import' ? 'grid' : library_view_controls.view_id}
          />
        )
      }
    </CoverFlowTagEditorContext.Provider>
  )
}

function FrameRouter({ query_views }: { query_views: QueryViewsState }) {
  const workspace = useWorkspace(query_views.views)
  const { layout, controls } = workspace
  const documents = useDocuments()
  const quick = useQuickTags()
  const policy = useContentPolicy({
    policy: query_views.sidebar_options.content_policy,
    on_change: content_policy => void query_views.updateSidebarOptions({ content_policy }),
  })
  const [image, setImageDetail] = useState<Detail | null>(null)
  const [book, setBookTextureItem] = useState<Item | null>(null)
  const [overlayReader, setOverlayReader] = useState<ItemID | null>(null)
  const currentLayout = useRef(layout)
  currentLayout.current = layout
  const showReader = useCallback((pane: Pane, id: ItemID) => {
    const current = currentLayout.current
    if (current.active !== pane.id || current.panes.find(p => p.id === pane.id)?.path !== pane.path) return
    const { base, related_item_id, gallery_item_id } = pane.route
    if (current.panes[0].id !== pane.id || related_item_id || gallery_item_id ||
        base.kind === 'import' || base.kind === 'bulk_transform'
        || base.kind === 'blobs_clean' || base.kind === 'preferences'
        || base.kind === 'component_playground') {
      setOverlayReader(id)
      return
    }
    controls.open(pane.id, buildMangaViewerPath(buildBasePath(base), id, pane.path.match(/\?.*$/)?.[0]), false, pane.path)
  }, [controls])
  const reader = layout.panes.find(pane => pane.route.manga_item_id !== null)
  const mangaId = reader?.route.manga_item_id ?? overlayReader
  const detail = useMemo(() => mangaId ? { item_id: mangaId } : null, [mangaId])
  const fullscreen = !!(image || book || mangaId)
  const intake = useImportIntake(workspace, fullscreen)
  const shared = { workspace, query_views, documents, policy, quick, intake, setImageDetail, setBookTextureItem, showReader, fullscreen }

  function title({ route }: Pane) {
    if (route.related_item_id) return '关联项目'
    if (route.gallery_item_id) return '图库'
    const base = route.base
    if (base.kind === 'document') return documents.tree?.nodes.get(base.item_id)?.title ?? '文档'
    if (base.kind === 'preferences' && base.page === 'integrity') return '仓库完整性检查'
    if (base.kind === 'query') return query_views.views.find(view => view.id === base.view_id)?.name ?? '一般查询'
    return { home: '主页', viewed: '待读&已读', rank: '依作者Rank查询', tags: '标签管理',
      bulk_transform: '批量转换', import: '导入', blobs_clean: 'Blob 存储管理',
      preferences: '偏好设置', component_playground: '组件展台' }[base.kind]
  }

  return <>
    <div className="frame workspace" {...(fullscreen ? { inert: '' } : {})}>
      <WorkspaceSidebar shared={shared} />
      <PaneLayout workspace={workspace} title={title}>{() => <PaneContent shared={shared} />}</PaneLayout>
    </div>
    <PhotoDetail detail={image} onCancel={() => setImageDetail(null)} />
    <MangaViewer detail={detail} onCancel={() => {
      setOverlayReader(null)
      if (reader) controls.open(reader.id, reader.back ?? buildBasePath(reader.route.base) + (reader.path.match(/\?.*$/)?.[0] ?? ''), true)
    }} />
    {book && <BookTextureDialog item={book} content_filter={policy.content_filter}
      onClose={() => setBookTextureItem(null)} onSaved={() => setBookTextureItem(null)} />}
  </>
}

export default function Frame() {
  const query_views = useQueryViews()

  if (query_views.loading) {
    return (
      <div className="route-loading">
        <Spinner />
      </div>
    )
  }

  return <FrameRouter query_views={query_views} />
}
