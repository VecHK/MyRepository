import { ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { parseRawItems } from '../server/core/Item'
import type { Item, ItemID, Item_raw } from '../server/core/Item'
import { fileId2Url, requestAction } from './api/action'
import SideBarView from './views/sidebar'
import { useListing } from './views/ListingBar'
import { AppContext } from './App'
import Loading from './components/Loading'
import type { CoverClickEvent } from './views/Library/types'
import PhotoDetail, { Detail } from './components/Detail'
import { findListByProperty } from './utils/common'
import MangaViewer, { MangaViewerDetail } from './components/MangaViewer'
import QueryViews from './views/QueryViews'
import { useQueryViews } from './views/QueryViews/useQueryViews'
import { RankQueryBar } from './views/RankQuery'
import {
  DEFAULT_RANK,
  buildRankAuthorFilters,
  buildRankedMangaFilters,
  type FrameQuery,
  type RankValue,
} from './views/RankQuery/query'
import type { QueryView } from './views/QueryViews/query-view-data'
import Library from './views/Library'
import { getSelectedRootItems, hasChildItems } from './views/Library/selection'
import { rebuildThumbnail, type ThumbnailItemUpdate } from './views/Library/shared/rebuild-thumbnail'
import BookTextureDialog from './views/Bookshelf/BookTextureDialog'
import { BOOKSHELF_TAG_NAME, getBookTexture } from './views/Bookshelf/book-texture'
import LibraryViewActions from './views/Library/LibraryViewActions'
import { useLibraryViewControls } from './views/Library/useLibraryViewControls'
import HomeView from './views/Home'

async function rankItems(rank: RankValue) {
  const author_tag = await requestAction('getTagIfNoexistsWillCreateIt', 'type/author')

  const ranked_items = await requestAction('listingItemAdvanced', {
    filter_groups: buildRankAuthorFilters(author_tag.id, rank),
    sort_by: 'release_date',
    desc: false,
    limit: 50,
  })

  return requestAction('listingItemAdvanced', {
    filter_groups: buildRankedMangaFilters(
      ranked_items.map(item => item.title)
    ),
    sort_by: 'release_date',
    desc: false,
    limit: 200,
  })
}

type ItemsViewProps = {
  items: Item[]
  selected: ItemID[]
  onSelect(ids: ItemID[]): void
  onClickCover(ev: CoverClickEvent, item_id: ItemID): void
  onRenameItem(item: Item): void
  onSetupBookTexture(item: Item): void
  onMarkReaded(item: Item): void
  onRebuildItemThumb(item: Item): void
  onDeleteItem(item: Item): void
  onDeleteSelected(): void
}

function MainView({
  items,
  selected,
  onSelect,
  onClickCover,
  onRenameItem,
  onSetupBookTexture,
  onMarkReaded,
  onRebuildItemThumb,
  onDeleteItem,
  onDeleteSelected,
  topbar,
  loading,
}: ItemsViewProps & {
  topbar: ReactNode
  loading: boolean
}) {
  const {
    view_id,
    setViewId,
    multi_select,
    setMultiSelect,
  } = useLibraryViewControls()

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

  return (
    <main className="main-view">
      <section className="main-top-bar">
        <div className="main-top-bar-content">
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
          <LibraryViewActions
            view_id={view_id}
            multi_select={multi_select}
            on_view_change={setViewId}
            on_toggle_multi_select={toggle_multi_select}
          />
        </div>
      </section>
      {
        loading ? <Loading /> : (
          <div
            className="items-view"
            onClick={event => {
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
              selected_id_list={selected}
              view_id={view_id}
              multi_select={multi_select}
              onClickCover={onClickCover}
              onSelectOnly={select_only}
              onToggleSelect={toggle_select}
              onRenameItem={onRenameItem}
              onSetupBookTexture={onSetupBookTexture}
              onMarkReaded={onMarkReaded}
              onRebuildItemThumb={onRebuildItemThumb}
              onDeleteItem={onDeleteItem}
              onPrepareItemMenu={prepare_item_menu}
            />
          </div>
        )
      }
    </main>
  )
}

function useMyFetching<Data>(
  refreshkeys: unknown[],
  appendkeys: unknown[],
  init_data: Data,
  task: (type: 'refresh' | 'append') => Promise<Data>,
) {
  const [data, setData] = useState<Data>(init_data)
  const [error, setError] = useState<unknown>()
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    setLoading(true)
    task('refresh')
      .then(data => {
        setData(data)
      })
      .catch(setError)
      .finally(() => setLoading(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...refreshkeys])

  useEffect(() => {
    setLoading(true)
    task('append')
      .then(data => {
        setData(data)
      })
      .catch(setError)
      .finally(() => setLoading(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...appendkeys])

  return [data, error, loading, setData] as const
}

export default function Frame() {
  const { scroll_to_bottom_signal } = useContext(AppContext)

  const [selected_ids, setSelectedID] = useState<ItemID[]>([])

  const [active_query, setActiveQuery] = useState<FrameQuery>({ kind: 'home' })

  const [limit] = useState(50)

  const {
    views,
    loading: query_views_loading,
    addView,
    updateViewListing,
    deleteView,
  } = useQueryViews()
  const [active_view_id, setActiveViewId] = useState<ItemID | null>(null)
  const active_view = useMemo(() => (
    views.find(view => view.id === active_view_id)
  ), [views, active_view_id])

  const [
    {
      sort_by,
      desc,
      filter_groups,
      listing_data,
      apply_listing_data,
    },
    listing_bar,
  ] = useListing({ persist_default: false })

  const active_view_ref = useRef(active_view)
  const listing_data_ref = useRef(listing_data)
  const view_save_timer_ref = useRef<number | null>(null)

  useEffect(() => {
    if (views.length === 0) {
      return
    }
    if (
      active_view_id !== null &&
      views.some(view => view.id === active_view_id)
    ) {
      return
    }

    const first_view = views[0]
    setActiveViewId(first_view.id)
    apply_listing_data(first_view.listing)
  }, [active_view_id, apply_listing_data, views])

  const flushViewSave = useCallback(() => {
    if (view_save_timer_ref.current !== null) {
      window.clearTimeout(view_save_timer_ref.current)
      view_save_timer_ref.current = null
    }

    const view = active_view_ref.current
    if (view === undefined) {
      return
    }

    const data = listing_data_ref.current
    if (JSON.stringify(view.listing) === JSON.stringify(data)) {
      return
    }

    updateViewListing(view, data).catch(error => {
      console.warn('保存查询视图筛选配置失败', error)
    })
  }, [updateViewListing])

  useEffect(() => {
    active_view_ref.current = active_view
    listing_data_ref.current = listing_data

    if (active_view === undefined) {
      return
    }
    if (JSON.stringify(active_view.listing) === JSON.stringify(listing_data)) {
      return
    }

    if (view_save_timer_ref.current !== null) {
      window.clearTimeout(view_save_timer_ref.current)
    }
    view_save_timer_ref.current = window.setTimeout(() => {
      view_save_timer_ref.current = null
      updateViewListing(active_view, listing_data).catch(error => {
        console.warn('保存查询视图筛选配置失败', error)
      })
    }, 300)

    return () => {
      if (view_save_timer_ref.current !== null) {
        window.clearTimeout(view_save_timer_ref.current)
        view_save_timer_ref.current = null
      }
    }
  }, [active_view, listing_data, updateViewListing])

  useEffect(() => {
    return () => {
      flushViewSave()
    }
  }, [flushViewSave])

  useEffect(() => {
    setSelectedID([])
  }, [active_query, desc, filter_groups, limit, sort_by])

  const [listing_mode, setListingMode] = useState<'refresh' | 'append'>('refresh')

  const [is_loading, setLoading] = useState(true)
  const [items, setItems] = useState<Item[]>([])
  const loading_ref = useRef(false)
  const refreshItems = useCallback(() => {
    if (active_query.kind === 'home') {
      loading_ref.current = false
      setLoading(false)
      return
    }
    if (loading_ref.current) {
      return
    }

    loading_ref.current = true
    setLoading(true)
    if (active_query.kind === 'rank') {
      return rankItems(active_query.rank).then((new_raw_items) => {
        setItems(() => {
          setLoading(false)
          loading_ref.current = false
          return parseRawItems(new_raw_items as any as Item_raw[])
        })
      })
    } else {
      return requestAction('listingItemAdvanced', {
        after_id: undefined,
        filter_groups,
        sort_by,
        desc,
        limit,
      }).then((new_raw_items) => {
        setItems(() => {
          setLoading(false)
          loading_ref.current = false
          return parseRawItems(new_raw_items as any as Item_raw[])
        })
      })
    }
  }, [active_query, desc, filter_groups, limit, sort_by])

  const [is_appending, setAppending] = useState(false)

  useEffect(() => {
    const id = Date.now()
    const handler = () => {
      // console.log('bottom append', id, loading_ref.current)
      if (loading_ref.current) {
        return
      }
      if (active_query.kind === 'rank' || active_query.kind === 'home') {
        return
      }

      loading_ref.current = true
      setAppending(true)

      const last_item = items[items.length - 1]

      requestAction('listingItemAdvanced', {
        after_id: last_item.id,
        filter_groups,
        sort_by,
        desc,
        limit,
      }).then((new_raw_items) => {
        setItems((prev_items) => {
          setTimeout(() => {
            loading_ref.current = false
            setAppending(false)
          }, 300)
          const items = parseRawItems(new_raw_items as any as Item_raw[])
          return [...prev_items, ...items]
        })
      })
    }
    scroll_to_bottom_signal.receive(handler)
    return () => {
      console.log('cancelReceive', id)
      scroll_to_bottom_signal.cancelReceive(handler)
    }
  }, [active_query, desc, filter_groups, items, limit, scroll_to_bottom_signal, sort_by])

  useEffect(() => {
    refreshItems()
  }, [refreshItems])

  const selected_items = useMemo(() => {
    return items.filter(item => {
      return selected_ids.includes(item.id)
    })
  }, [items, selected_ids])

  const [image_detail, setImageDetail] = useState<Detail | null>(null)
  const [manga_detail, setMangaViewer] = useState<MangaViewerDetail | null>(null)
  const [book_texture_item, setBookTextureItem] = useState<Item | null>(null)
  const [home_refresh_key, setHomeRefreshKey] = useState(0)

  const markItemReaded = useCallback(async (item: Item) => {
    if (getBookTexture(item) === null) {
      window.alert('请先设定图书贴图')
      return
    }

    try {
      const tag = await requestAction(
        'getTagIfNoexistsWillCreateIt',
        BOOKSHELF_TAG_NAME,
      )
      if (item.tags.includes(tag.id)) {
        return
      }
      const tags = [...new Set([...item.tags, tag.id])]
      await requestAction('updateItem', {
        id: item.id,
        data: { tags },
      })
      setItems(prev => prev.map(current => (
        current.id === item.id ? { ...current, tags } : current
      )))
    } catch (error) {
      console.error('标记为已读失败', error)
      window.alert('标记为已读失败')
    }
  }, [])

  const openItemCover = useCallback((item: Item, event: CoverClickEvent) => {
    const { from, thumbBlobUrl } = event
    if (Array.isArray(item.original)) {
      const allow_tags = [
        'type/artistcg',
        'type/doujinshi',
        'type/manga',
      ].map(tag => requestAction('getTagIfNoexistsWillCreateIt', tag))
      Promise.all(allow_tags).then(tags => {
        for (const tag of tags) {
          if (item.tags.includes(tag.id)) {
            setMangaViewer({ item_id: item.id })
            return
          }
        }
      })
    } else if (!Array.isArray(item.original) && item.original) {
      requestAction('imageDimession', item.original).then(dim => {
        if (dim.height && dim.width) {
          setImageDetail({
            from,
            thumb: thumbBlobUrl,
            src: fileId2Url(item.original as NonNullable<typeof item.original>),
            height: dim.height,
            width: dim.width,
          })
        } else {
          alert('获取图片长宽失败')
        }
      })
    }
  }, [])

  const deleteSelectedItems = useCallback(async () => {
    const roots = getSelectedRootItems(items, selected_ids)
    if (roots.length === 0) {
      return
    }

    const message = roots.some(hasChildItems)
      ? '选中的项目中含有子项目，删除会删掉所有的子项目，你确定吗？'
      : `确定删除选中的 ${selected_ids.length} 个项目吗？`

    if (!window.confirm(message)) {
      return
    }

    const deleted_ids = new Set<ItemID>()
    try {
      for (const item of roots) {
        const result = await requestAction('deleteItemRecursive', item.id)
        for (const id of result.deleted_ids) {
          deleted_ids.add(id)
        }
      }
    } catch (error) {
      console.error('批量删除失败', error)
      window.alert('批量删除失败')
    }

    if (deleted_ids.size > 0) {
      setItems(prev => prev.filter(item => !deleted_ids.has(item.id)))
      setSelectedID(prev => prev.filter(id => !deleted_ids.has(id)))
    }
  }, [items, selected_ids])

  const rebuildItemThumb = useCallback(async (item: Item) => {
    try {
      const updates = await rebuildThumbnail(item)
      const update_map = new Map<ItemID, ThumbnailItemUpdate>(
        updates.map(update => [update.id, update]),
      )
      setItems(prev => prev.map(current => {
        const update = update_map.get(current.id)
        return update === undefined
          ? current
          : {
              ...current,
              cover: update.cover,
              cover_width: update.cover_width,
              cover_height: update.cover_height,
            }
      }))
    } catch (error) {
      console.error('重建缩略图失败', error)
      window.alert('重建缩略图失败')
    }
  }, [])

  const deleteItem = useCallback(async (item: Item) => {
    try {
      const { deleted_ids } = await requestAction(
        'deleteItemRecursive',
        item.id,
      )
      const deleted_id_set = new Set<ItemID>(deleted_ids)
      setItems(prev => prev.filter(current => !deleted_id_set.has(current.id)))
      setSelectedID(prev => prev.filter(id => !deleted_id_set.has(id)))
    } catch (error) {
      console.error('删除失败', error)
      window.alert('删除失败')
    }
  }, [])

  const renameItem = useCallback(async (item: Item) => {
    const raw_title = window.prompt('重新命名', item.title)
    if (raw_title === null) {
      return
    }
    const title = raw_title.trim()
    if (title === '' || title === item.title) {
      return
    }

    try {
      await requestAction('updateItem', {
        id: item.id,
        data: { title },
      })
      setItems(prev => prev.map(current => (
        current.id === item.id ? { ...current, title } : current
      )))
    } catch (error) {
      console.error('重新命名失败', error)
      window.alert('重新命名失败')
    }
  }, [])

  function selectQueryView(view_id: ItemID) {
    if (
      view_id === active_view_id &&
      active_query.kind === 'listing'
    ) {
      return
    }

    flushViewSave()

    const view = views.find(item => item.id === view_id)
    if (view === undefined) {
      return
    }
    setActiveQuery({ kind: 'listing' })
    setActiveViewId(view_id)
    apply_listing_data(view.listing)
  }

  async function addQueryView() {
    const raw_name = window.prompt('请输入查询名称')
    if (raw_name === null) {
      return
    }
    const name = raw_name.trim()
    if (name === '') {
      return
    }

    flushViewSave()

    try {
      const view = await addView(name, listing_data)
      setActiveQuery({ kind: 'listing' })
      setActiveViewId(view.id)
      apply_listing_data(view.listing)
    } catch (error) {
      console.error('创建查询失败', error)
      window.alert('创建查询失败')
    }
  }

  async function deleteQueryView(view: QueryView) {
    if (!window.confirm(`确定删除查询「${view.name}」吗？`)) {
      return
    }

    try {
      const remaining = await deleteView(view.id, listing_data)
      if (active_view_id !== view.id) {
        return
      }

      const next = remaining[0]
      setActiveViewId(next.id)
      apply_listing_data(next.listing)
    } catch (error) {
      console.error('删除查询失败', error)
      window.alert('删除查询失败')
    }
  }

  const query_views_node = (
    <QueryViews
      views={views}
      active_query={active_query}
      active_view_id={active_view_id}
      loading={query_views_loading}
      on_select_view={selectQueryView}
      on_select_home={() => {
        flushViewSave()
        setActiveQuery({ kind: 'home' })
      }}
      on_select_rank={() => {
        if (active_query.kind !== 'rank') {
          flushViewSave()
          setActiveQuery({ kind: 'rank', rank: DEFAULT_RANK })
        }
      }}
      on_add_view={addQueryView}
      on_delete_view={deleteQueryView}
    />
  )

  const rank_query_bar = active_query.kind === 'rank' ? (
    <RankQueryBar
      rank={active_query.rank}
      on_change={rank => setActiveQuery({ kind: 'rank', rank })}
    />
  ) : undefined

  return (
    <div className="frame" style={{ display: 'flex' }}>
      <SideBarView
        query_views={query_views_node}
        selected_items={selected_items}
        onItemsUpdate={(new_items) => {
          const will_update_ids = new_items.map(i => i.id)
          ;(async () => {
            for (const item of new_items) {
              const new_tags = [...new Set(item.tags)]
              console.log('updateItem tag', item.id, new_tags)
              await requestAction('updateItem', {
                id: item.id,
                data: { tags: new_tags }
              })
            }

            const filtered_items = parseRawItems(
              await requestAction('filterList', {
                ids: will_update_ids,
                filter_groups,
              }) as any as Item_raw[]
            )
            const filtered_item_ids = filtered_items.map(i => i.id)

            setItems(items => {
              return items
                .map(item => {
                  const idx = filtered_item_ids.indexOf(item.id)
                  if (idx !== -1) {
                    return filtered_items[idx]
                  } else {
                    return item
                  }
                })
                .filter((item) => {
                  if (will_update_ids.includes(item.id)) {
                    return filtered_item_ids.includes(item.id)
                  } else {
                    return true
                  }
                })
            })
          })()
        }}
        onClickAllSelect={() => {
          setSelectedID(() => items.map(item => item.id))
        }}
        onSubmitTags={() => console.log('onSubmitTags')}
        onDeleteTags={() => console.log('onDeleteTags')}
        onUpdateTag={() => console.log('onUpdateTag')}
      />
      {
        active_query.kind === 'home'
          ? (
            <HomeView
              query_views={views}
              onOpenItem={openItemCover}
              onSetupBookTexture={setBookTextureItem}
              refresh_key={home_refresh_key}
            />
          )
          : (
        <MainView
          items={items}
          selected={selected_ids}
          onSelect={setSelectedID}
          topbar={rank_query_bar ?? listing_bar}
          loading={is_loading}
          onRenameItem={renameItem}
          onSetupBookTexture={setBookTextureItem}
          onMarkReaded={markItemReaded}
          onRebuildItemThumb={rebuildItemThumb}
          onDeleteItem={deleteItem}
          onDeleteSelected={deleteSelectedItems}
          onClickCover={(event, item_id) => {
            const idx = findListByProperty(items, 'id', item_id)
            if (idx !== -1) {
              openItemCover(items[idx], event)
            }
          }}
        />
          )
      }
      <PhotoDetail
        detail={image_detail}
        onCancel={() => {
          setImageDetail(null)
        }}
      />

      <MangaViewer
        detail={manga_detail}
        onCancel={() => {
          setMangaViewer(null)
        }}
        onItemUpdated={updated => {
          setItems(prev => prev.map(current => (
            current.id === updated.id ? updated : current
          )))
          setBookTextureItem(prev => (
            prev !== null && prev.id === updated.id ? updated : prev
          ))
        }}
      />
      {
        book_texture_item !== null && (
          <BookTextureDialog
            item={book_texture_item}
            onClose={() => setBookTextureItem(null)}
            onSaved={updated => {
              setItems(prev => prev.map(current => (
                current.id === updated.id ? updated : current
              )))
              setBookTextureItem(null)
              setHomeRefreshKey(key => key + 1)
            }}
          />
        )
      }
    </div>
  )
}
