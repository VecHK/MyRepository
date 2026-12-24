import type { ContentItemView } from '../../../shared/item'
import { useEffect, useState } from 'react'

import { parseRawItem, parseRawItems } from '../../../shared/item'
import { item_tag_ids, with_item_tags } from '../../../shared/item'
import type { Item, ItemID, Item_raw } from '../../../shared/item'
import type { FilterGroup } from '../../../shared/filter'
import type { Tag, TagID } from '../../../shared/tag'
import { requestAction } from 'web/api/action'
import { appAlert } from 'web/components/AppDialog'

import { withContentPolicyFilter } from '../../content-policy'
import type { LibraryViewId } from './display'
import Library from './index'
import ViewModeMenu from './ViewModeMenu'
import { LIBRARY_VIEWS } from './view-registry'
import type { CoverClickEvent } from './types'
import { useLibraryTagInfo } from './shared/useLibraryTagInfo'
import { subscribe_item_deletions, subscribe_item_updates } from './shared/item-updates'
import {
  buildRelatedItemsFilterGroups,
  getItemRelatedTagIds,
  groupRelatedItemsByTag,
} from './shared/related-items'

const RELATED_ITEMS_PAGE_SIZE = 100

export default function RelatedItemsView({
  source_item_id,
  quick_tags,
  content_filter,
  view_id,
  on_view_change,
  on_back,
  on_open_item,
  on_rename_item,
  on_setup_book_texture,
  on_mark_readed,
  on_delete_item,
  on_toggle_item_tag,
  on_open_related_items,
  on_open_gallery_items,
  on_selected_items_change,
  update_selected_items_tags_ref,
}: {
  source_item_id: ItemID
  quick_tags: Tag[]
  content_filter: FilterGroup | null
  view_id: LibraryViewId
  on_view_change: (view_id: LibraryViewId) => void
  on_back: () => void
  on_open_item: (item: Item, event: CoverClickEvent) => void
  on_rename_item: (item: Item, title: string) => void | Promise<void>
  on_setup_book_texture: (item: Item) => void
  on_mark_readed: (item: Item) => void | Promise<void>
  on_delete_item: (item: Item) => void | Promise<void>
  on_toggle_item_tag: (item: Item, tag: Tag) => void | Promise<void>
  on_open_related_items: (item: Item) => void
  on_open_gallery_items: (item: Item) => void
  on_selected_items_change: (items: Item[]) => void
  update_selected_items_tags_ref: {
    current: ((items: Pick<ContentItemView, 'id' | 'tags'>[]) => Promise<boolean>) | null
  }
}) {
  const tag_info = useLibraryTagInfo()
  const [source_item, setSourceItem] = useState<Item | null>(null)
  const [related_tag_ids, setRelatedTagIds] = useState<TagID[]>([])
  const [items, setItems] = useState<Item[]>([])
  const [selected_id_list, setSelectedIdList] = useState<ItemID[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reload_key, setReloadKey] = useState(0)

  useEffect(() => subscribe_item_updates(updated_item => {
    setItems(current => current.map(item => (
      item.id === updated_item.id ? updated_item : item
    )))
    setSourceItem(current => (
      current !== null && current.id === updated_item.id ? updated_item : current
    ))
  }), [])
  useEffect(() => subscribe_item_deletions(deleted_item_ids => {
    const deleted_ids = new Set(deleted_item_ids)
    setItems(current => current.filter(item => !deleted_ids.has(item.id)))
    setSelectedIdList(current => current.filter(id => !deleted_ids.has(id)))
  }), [])

  useEffect(() => {
    if (tag_info === null) {
      return
    }
    const available_related_tag_ids = tag_info.related_tag_ids

    let active = true
    setLoading(true)
    setError(null)
    setItems([])
    setSourceItem(null)
    setRelatedTagIds([])
    setSelectedIdList([])

    async function load() {
      try {
        const source = parseRawItem(
          await requestAction('getItem', { item_id: source_item_id }) as unknown as Item_raw,
        )
        if (!active) {
          return
        }
        setSourceItem(source)
        const tag_ids = getItemRelatedTagIds(
          item_tag_ids(source),
          available_related_tag_ids,
        )
        setRelatedTagIds(tag_ids)
        if (tag_ids.length === 0) {
          setLoading(false)
          return
        }

        const filter_groups = withContentPolicyFilter(
          buildRelatedItemsFilterGroups(tag_ids),
          content_filter,
        )
        const related_items: Item[] = []
        let after_id: ItemID | undefined

        while (true) {
          const raw_items = await requestAction('listingItemAdvanced', {
            after_id,
            filter_groups,
            sort_by: 'id',
            desc: false,
            limit: RELATED_ITEMS_PAGE_SIZE,
          })
          if (!active) {
            return
          }
          const page = parseRawItems(raw_items as unknown as Item_raw[])
          related_items.push(
            ...page.filter(item => item.id !== source_item_id),
          )
          if (page.length < RELATED_ITEMS_PAGE_SIZE) {
            break
          }
          after_id = page[page.length - 1].id
        }

        if (active) {
          setItems(related_items)
          setLoading(false)
        }
      } catch (load_error) {
        console.error('加载关联项失败', load_error)
        if (active) {
          setError('加载关联项失败')
          setLoading(false)
        }
      }
    }

    void load()
    return () => {
      active = false
    }
  }, [
    content_filter,
    reload_key,
    source_item_id,
    tag_info,
  ])

  useEffect(() => {
    const selected_items = [
      ...(source_item !== null && selected_id_list.includes(source_item.id)
        ? [source_item]
        : []),
      ...items.filter(item => selected_id_list.includes(item.id)),
    ]
    on_selected_items_change(selected_items)
  }, [items, on_selected_items_change, selected_id_list, source_item])

  useEffect(() => {
    return () => {
      on_selected_items_change([])
    }
  }, [on_selected_items_change])

  function reload() {
    setReloadKey(key => key + 1)
  }

  function mutate_then_reload(action: () => void | Promise<void>) {
    void Promise.resolve(action()).then(
      reload,
      mutation_error => console.error('关联项操作失败', mutation_error),
    )
  }

  async function toggle_item_tag(item: Item, tag: Tag) {
    const next_tags = item_tag_ids(item).includes(tag.id)
      ? item_tag_ids(item).filter(tag_id => tag_id !== tag.id)
      : [...new Set([...item_tag_ids(item), tag.id])]
    await on_toggle_item_tag(item, tag)
    if (item.id === source_item_id) {
      if (tag_info?.related_tag_ids.has(tag.id)) {
        reload()
        return
      }
      setSourceItem(current => (
        current !== null && current.id === item.id
          ? with_item_tags(current, next_tags)
          : current
      ))
      return
    }
    setItems(current_items => current_items.flatMap(current => {
      if (current.id !== item.id) {
        return [current]
      }
      if (!next_tags.some(tag_id => related_tag_ids.includes(tag_id))) {
        return []
      }
      return [with_item_tags(current, next_tags)]
    }))
  }

  async function update_selected_items_tags(
    new_items: Pick<ContentItemView, 'id' | 'tags'>[],
  ): Promise<boolean> {
    try {
      for (const item of new_items) {
        await requestAction('updateItem', {
          id: item.id,
          data: { tags: [...new Set(item_tag_ids(item))] },
        })
      }
    } catch (error) {
      console.error('更新标签失败', error)
      await appAlert('更新标签失败')
      return false
    }

    const next_tags_by_id = new Map(new_items.map(item => [
      item.id,
      [...new Set(item_tag_ids(item))],
    ]))
    if (source_item !== null) {
      const next_tags = next_tags_by_id.get(source_item.id)
      if (next_tags !== undefined) {
        const next_related_tag_ids = getItemRelatedTagIds(
          next_tags,
          tag_info?.related_tag_ids ?? new Set<TagID>(),
        )
        const same_related_tags = (
          next_related_tag_ids.length === related_tag_ids.length &&
          next_related_tag_ids.every(tag_id => related_tag_ids.includes(tag_id))
        )
        setSourceItem(with_item_tags(source_item, next_tags))
        if (!same_related_tags) {
          reload()
          return true
        }
      }
    }

    setItems(current_items => current_items.flatMap(item => {
      const next_tags = next_tags_by_id.get(item.id)
      if (next_tags === undefined) {
        return [item]
      }
      if (!next_tags.some(tag_id => related_tag_ids.includes(tag_id))) {
        return []
      }
      return [with_item_tags(item, next_tags)]
    }))
    return true
  }

  useEffect(() => {
    update_selected_items_tags_ref.current = update_selected_items_tags
  })

  useEffect(() => {
    return () => {
      update_selected_items_tags_ref.current = null
    }
  }, [update_selected_items_tags_ref])

  function delete_source_then_back(item: Item) {
    void Promise.resolve(on_delete_item(item)).then(
      on_back,
      mutation_error => console.error('关联项操作失败', mutation_error),
    )
  }

  function prepare_item_menu(item_id: ItemID) {
    setSelectedIdList(current => (
      current.length === 1 && current[0] === item_id ? current : [item_id]
    ))
  }

  function toggle_item_selection(item_id: ItemID) {
    setSelectedIdList(current => (
      current.includes(item_id)
        ? current.filter(id => id !== item_id)
        : [...current, item_id]
    ))
  }

  function render_library(library_items: Item[], is_source: boolean) {
    return (
      <Library
        items={library_items}
        quick_tags={quick_tags}
        selected_id_list={selected_id_list}
        view_id={view_id}
        multi_select={false}
        onClickCover={(event, item_id) => {
          const item = library_items.find(current => current.id === item_id)
          if (item !== undefined) {
            on_open_item(item, event)
          }
        }}
        onSelectOnly={item_id => setSelectedIdList([item_id])}
        onToggleSelect={toggle_item_selection}
        onSelectMany={setSelectedIdList}
        onRenameItem={(item, title) => mutate_then_reload(() => on_rename_item(item, title))}
        onSetupBookTexture={on_setup_book_texture}
        onMarkReaded={item => mutate_then_reload(() => on_mark_readed(item))}
        onDeleteItem={item => {
          if (is_source) {
            delete_source_then_back(item)
            return
          }
          mutate_then_reload(() => on_delete_item(item))
        }}
        onOpenRelatedItems={on_open_related_items}
        onOpenGalleryItems={on_open_gallery_items}
        onToggleItemTag={(item, tag) => toggle_item_tag(item, tag)}
        onPrepareItemMenu={prepare_item_menu}
      />
    )
  }

  const title_text = source_item === null
    ? '关联项目'
    : `${source_item.title}的关联项目`
  const related_groups = groupRelatedItemsByTag(items, related_tag_ids)

  return (
    <main className="main-view related-items-view">
      <section className="main-top-bar">
        <div className="main-top-bar-content">
          <div className="main-top-bar-left related-items-topbar">
            <button
              type="button"
              className="related-items-back"
              onClick={on_back}
            >返回</button>
            <h1 className="related-items-title">{title_text}</h1>
          </div>
          <div className="library-view-actions">
            <ViewModeMenu
              views={LIBRARY_VIEWS}
              active_id={view_id}
              on_change={on_view_change}
            />
          </div>
        </div>
      </section>
      <div className="items-view">
        {loading
          ? <div className="related-items-message">加载中…</div>
          : error !== null
            ? (
              <div className="related-items-message is-error" role="alert">
                <span>{error}</span>
                <button type="button" onClick={reload}>重试</button>
              </div>
            )
            : source_item === null
              ? <div className="related-items-message">没有找到项目</div>
              : (
                  <div className="related-items-sections">
                    <section
                      className="related-items-section related-items-original"
                      aria-labelledby="related-items-original-title"
                    >
                      <header className="related-items-section-header">
                        <h2
                          id="related-items-original-title"
                          className="related-items-section-title"
                        >原 Item</h2>
                      </header>
                      {render_library([source_item], true)}
                    </section>
                    {related_groups.length === 0
                      ? (
                        <div className="related-items-message related-items-no-groups">
                          这个项目没有关联 tag
                        </div>
                      )
                      : related_groups.map(group => {
                        const tag_name = (
                          tag_info?.related_tag_names.get(group.tag_id) ??
                          `sys/related/${group.tag_id}`
                        )
                        return (
                          <section
                            key={group.tag_id}
                            className="related-items-section related-items-group"
                            aria-labelledby={`related-items-tag-${group.tag_id}`}
                          >
                            <header className="related-items-section-header">
                              <h2
                                id={`related-items-tag-${group.tag_id}`}
                                className="related-items-section-title related-items-tag-name"
                                title={tag_name}
                              >{tag_name}</h2>
                              <span className="related-items-section-count">
                                {group.items.length} 个项目
                              </span>
                            </header>
                            {group.items.length === 0
                              ? (
                                <div className="related-items-section-empty">
                                  这个分组暂无其他项目
                                </div>
                              )
                              : render_library(group.items, false)}
                          </section>
                        )
                      })}
                  </div>
                )}
      </div>
    </main>
  )
}
