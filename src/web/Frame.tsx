import { ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { itemID, parseRawItems } from '../server/core/Item'
import type { Item, ItemID, Item_raw } from '../server/core/Item'
import type { FilterGroup, FilterRule, FilterRuleLogic, ItemIndexedField } from '../server/core/ItemPool'
import { fileId2Url, requestAction } from './api/action'
import moment from 'moment'
import SideBarView from './views/sidebar'
import Masonry from './views/ViewItemsByMasonry'
import { remove } from 'ramda'
import { useListing } from './views/ListingBar'
import { AppContext } from './App'
import Loading from './components/Loading'
import { CoverClickEvent } from './components/PhotoBox'
import PhotoDetail, { Detail } from './components/Detail'
import { findListByProperty } from './utils/common'
import MangaViewer, { MangaViewerDetail } from './components/MangaViewer'
import RepositoryTabs from './views/RepositoryTabs'
import { useRepositoryTabs } from './views/RepositoryTabs/useRepositoryTabs'
import { REPOSITORY_TAB_TAG_NAME, type RepositoryTab } from './views/RepositoryTabs/tab-data'

function ViewItemsByTable({ items, selected, onSelect }: ItemsViewProps) {
  return (
    <>
      <table className="items-view-table">
        <thead>
          <tr>
            <th scope="col">预览</th>
            <th scope="col">文件名</th>
            <th scope="col">发布时间</th>
            <th scope="col">创建时间</th>
            <th scope="col">更新时间</th>
          </tr>
        </thead>
        <tbody>
          {
            items.map(item => {
              const is_selected = selected.includes(item.id)
              return (
                <tr
                  className="item"
                  key={item.id}
                  onClick={() => {
                    const set = new Set([...selected, item.id])
                    if (is_selected) {
                      set.delete(item.id)
                      onSelect([...set])
                    } else {
                      onSelect([...set])
                    }
                  }}
                  style={{
                    background: is_selected ? 'rgba(0, 0, 0, 0.15)' : ''
                  }}
                >
                  <th>
                    <img src={item.cover ? fileId2Url(item.cover) : undefined} style={{ width: '24px' }} />
                  </th>
                  <td>{ item.title }</td>
                  <td>{ item.release_date ? moment(new Date(item.release_date)).format('YY/DD/MM hh:mm:ss') : 'N/A' }</td>
                  <td>{ moment(new Date(item.create_date)).format('YYYY/MM/DD hh:mm:ss') }</td>
                  <td>{ moment(new Date(item.update_date)).format('YYYY/MM/DD hh:mm:ss') }</td>
                </tr>
              )
            })
          }
        </tbody>
      </table>
    </>
  )
}

const repository_tab_exclusion: FilterGroup = {
  invert: false,
  logic: 'and',
  rules: [{
    input: REPOSITORY_TAB_TAG_NAME,
    logic: 'and',
    invert: true,
    name: '__tagname_contains',
  }],
}

async function rankItems() {
  const author_tag = await requestAction('getTagIfNoexistsWillCreateIt', 'type/author')

  const ranked_items = await requestAction('listingItemAdvanced', {
    filter_groups: [{
      invert: false,
      logic: 'and',
      rules: [{
        input: author_tag.id,
        logic: 'and',
        invert: false,
        name: 'has_tag'
      }, {
        input: { name: 'rank', value: '💘💘💘' },
        logic: 'and',
        invert: false,
        name: 'attribute_equal'
      }]
    }, repository_tab_exclusion],
    sort_by: 'release_date',
    desc: false,
    limit: 50,
  })

  return requestAction('listingItemAdvanced', {
    filter_groups: [{
      invert: false,
      logic: 'and',
      rules: [{
        input: 'Viewed',
        logic: 'and',
        invert: true,
        name: '__tagname_contains'
      }, {
        input: 'type/manga',
        logic: 'and',
        invert: false,
        name: '__tagname_contains'
      }]
    }, {
      invert: false,
      logic: 'and',
      rules: [{
        input: 'must read',
        logic: 'or',
        invert: false,
        name: '__tagname_contains'
      }, {
        input: 'need read',
        logic: 'or',
        invert: false,
        name: '__tagname_contains'
      }]
    }, {
      invert: false,
      logic: 'and',
      rules: ranked_items.map<FilterRule>(t => ({
        input: `author/${t.title}`,
        logic: 'or',
        invert: false,
        name: '__tagname_contains'
      }))
    }, repository_tab_exclusion],
    sort_by: 'release_date',
    desc: false,
    limit: 200,
  })
}

type ItemsViewProps = {
  items: Item[]
  selected: ItemID[]
  onSelect(ids: ItemID[]): void
  onDrag(): void
  onDragIn(): void
  onOpen(): void
  onRightClick(): void
  onViewChildrens(): void
  onViewParent(): void
  onClickCover(ev: CoverClickEvent, item_id: ItemID): void
}

function MainView({ items, loading, error, ...remain_props }: ItemsViewProps & {
  topbar: ReactNode
  loading: boolean
  error: any
}) {
  const [show_type, setShowType] = useState<'table' | 'masonry' | 'grid' | 'coverflow'>('masonry')

  const items_view_node = useMemo(() => {
    if (show_type === 'table') {
      return <ViewItemsByTable items={items} {...remain_props} />
    } else if (show_type === 'masonry') {
      return <ViewItemsByMasonry items={items} {...remain_props} />
    } else {
      return <>unsupport showtype</>
    }
  }, [items, remain_props, show_type])

  return (
    <main className="main-view">
      <section className="main-top-bar" style={{ position: 'sticky', top: 0, zIndex: 1 }}>
        { remain_props.topbar }
        {/* <FilterManager
          client_filter_rules={client_filter_rules}
        /> */}
      </section>
      {
        loading ? <Loading /> : (
          <div className="items-view">{items_view_node}</div>
        )
      }
    </main>
  )
}

function ViewItemsByMasonry(props: ItemsViewProps) {
  return (
    <Masonry
      cannot_select_vote={false}
      show_vote_button={true}
      list={props.items}
      selected_id_list={props.selected}
      onClickCover={props.onClickCover}
      onClickVote={(item_id) => {
        const idx = props.selected.indexOf(itemID(item_id))
        if (idx !== -1) {
          props.onSelect(remove(idx, 1, props.selected))
        } else {
          props.onSelect([ ...props.selected, itemID(item_id) ])
        }
        // console.log('onClickVote')
      }}
    />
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

  const rankmode_ref = useRef(false)

  const [limit] = useState(50)

  const {
    tabs,
    loading: tabs_loading,
    addTab,
    updateTabListing,
    deleteTab,
  } = useRepositoryTabs()
  const [active_tab_id, setActiveTabId] = useState<ItemID | null>(null)
  const active_tab = useMemo(() => (
    tabs.find(tab => tab.id === active_tab_id)
  ), [tabs, active_tab_id])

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

  const active_tab_ref = useRef(active_tab)
  const listing_data_ref = useRef(listing_data)
  const tab_save_timer_ref = useRef<number | null>(null)

  useEffect(() => {
    if (tabs.length === 0) {
      return
    }
    if (
      active_tab_id !== null &&
      tabs.some(tab => tab.id === active_tab_id)
    ) {
      return
    }

    const first_tab = tabs[0]
    setActiveTabId(first_tab.id)
    apply_listing_data(first_tab.listing)
  }, [active_tab_id, apply_listing_data, tabs])

  const flushTabSave = useCallback(() => {
    if (tab_save_timer_ref.current !== null) {
      window.clearTimeout(tab_save_timer_ref.current)
      tab_save_timer_ref.current = null
    }

    const tab = active_tab_ref.current
    if (tab === undefined) {
      return
    }

    const data = listing_data_ref.current
    if (JSON.stringify(tab.listing) === JSON.stringify(data)) {
      return
    }

    updateTabListing(tab, data).catch(error => {
      console.warn('保存标签页筛选配置失败', error)
    })
  }, [updateTabListing])

  useEffect(() => {
    active_tab_ref.current = active_tab
    listing_data_ref.current = listing_data

    if (active_tab === undefined) {
      return
    }
    if (JSON.stringify(active_tab.listing) === JSON.stringify(listing_data)) {
      return
    }

    if (tab_save_timer_ref.current !== null) {
      window.clearTimeout(tab_save_timer_ref.current)
    }
    tab_save_timer_ref.current = window.setTimeout(() => {
      tab_save_timer_ref.current = null
      updateTabListing(active_tab, listing_data).catch(error => {
        console.warn('保存标签页筛选配置失败', error)
      })
    }, 300)

    return () => {
      if (tab_save_timer_ref.current !== null) {
        window.clearTimeout(tab_save_timer_ref.current)
        tab_save_timer_ref.current = null
      }
    }
  }, [active_tab, listing_data, updateTabListing])

  useEffect(() => {
    return () => {
      flushTabSave()
    }
  }, [flushTabSave])

  useEffect(() => {
    setSelectedID([])
  }, [filter_groups, sort_by, desc, limit])

  const [listing_mode, setListingMode] = useState<'refresh' | 'append'>('refresh')

  const error = false
  const [is_loading, setLoading] = useState(true)
  const [items, setItems] = useState<Item[]>([])
  const loading_ref = useRef(false)
  const refreshItems = useCallback(() => {
    if (loading_ref.current) {
      return
    }

    loading_ref.current = true
    setLoading(true)
    if (rankmode_ref.current) {
      return rankItems().then((new_raw_items) => {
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
  }, [desc, filter_groups, limit, sort_by])

  const [is_appending, setAppending] = useState(false)

  useEffect(() => {
    const id = Date.now()
    const handler = () => {
      // console.log('bottom append', id, loading_ref.current)
      if (loading_ref.current) {
        return
      }
      if (rankmode_ref.current) {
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
  }, [desc, filter_groups, items, limit, scroll_to_bottom_signal, sort_by])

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

  function selectRepositoryTab(tab_id: ItemID) {
    if (tab_id === active_tab_id) {
      return
    }

    flushTabSave()

    const tab = tabs.find(item => item.id === tab_id)
    if (tab === undefined) {
      return
    }
    setActiveTabId(tab_id)
    apply_listing_data(tab.listing)
  }

  async function addRepositoryTab() {
    const raw_name = window.prompt('请输入标签页名称')
    if (raw_name === null) {
      return
    }
    const name = raw_name.trim()
    if (name === '') {
      return
    }

    flushTabSave()

    try {
      const tab = await addTab(name, listing_data)
      setActiveTabId(tab.id)
      apply_listing_data(tab.listing)
    } catch (error) {
      console.error('新增标签页失败', error)
      window.alert('新增标签页失败')
    }
  }

  async function deleteRepositoryTab(tab: RepositoryTab) {
    if (!window.confirm(`确定删除标签页「${tab.name}」吗？`)) {
      return
    }

    try {
      const remaining = await deleteTab(tab.id, listing_data)
      if (active_tab_id !== tab.id) {
        return
      }

      const next = remaining[0]
      setActiveTabId(next.id)
      apply_listing_data(next.listing)
    } catch (error) {
      console.error('删除标签页失败', error)
      window.alert('删除标签页失败')
    }
  }

  const tabs_node = (
    <RepositoryTabs
      tabs={tabs}
      active_id={active_tab_id}
      loading={tabs_loading}
      on_select={selectRepositoryTab}
      on_add={addRepositoryTab}
      on_delete={deleteRepositoryTab}
    />
  )

  return (
    <div className="frame" style={{ display: 'flex' }}>
      <SideBarView
        tabs={tabs_node}
        onClickAuthorFav={() => {
          rankmode_ref.current = true
          refreshItems()
        }}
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
        onClickDelete={async () => {
          for (const id of selected_ids) {
            await requestAction('deleteItem', id)
          }
          setItems(items => {
            setSelectedID(() => [])
            return items.filter(item => !selected_ids.includes(item.id))
          })
        }}
        onClickAllSelect={() => {
          setSelectedID(() => items.map(item => item.id))
        }}
        onSubmitTags={() => console.log('onSubmitTags')}
        onDeleteTags={() => console.log('onDeleteTags')}
        onUpdateTag={() => console.log('onUpdateTag')}
      />
      <MainView
        items={items}
        selected={selected_ids}
        onSelect={setSelectedID}
        topbar={listing_bar}
        loading={is_loading}
        error={error}
        onDrag={() => {}}
        onDragIn={() => {}}
        onOpen={() => {}}
        onRightClick={() => {}}
        onViewChildrens={() => {}}
        onViewParent={() => {}}
        onClickCover={(
          { from, thumbBlobUrl },
          item_id,
        ) => {
          const idx = findListByProperty(items, 'id', item_id)
          console.log('click', idx)
          if (idx !== -1) {
            const item = items[idx]
            if (Array.isArray(item.original)) {
              // const items = item.original
              const allow_tags = ['type/artistcg', 'type/doujinshi','type/manga'].map(tag => {
                return requestAction('getTagIfNoexistsWillCreateIt', tag)
              })
              Promise.all(allow_tags).then(allow_tags => {
                for (const tag of allow_tags) {
                  console.log(item.tags.includes(tag.id), tag)
                  if (item.tags.includes(tag.id)) {
                    setMangaViewer({
                      direction: 'rtl',
                      item_id: item.id,
                    })
                    return
                  }
                }
              })
            } else if (!Array.isArray(item.original) && item.original) {
              const res = requestAction('imageDimession', item.original).then(dim => {
                if (dim.height && dim.width) {
                  setImageDetail({
                    from: from,
                    thumb: thumbBlobUrl,
                    src: fileId2Url((item.original || 0) as any),
                    height: dim.height,
                    width: dim.width
                  })
                } else {
                  alert('获取图片长宽失败')
                }
              })
            }
          }
        }}
      />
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
      />
    </div>
  )
}
