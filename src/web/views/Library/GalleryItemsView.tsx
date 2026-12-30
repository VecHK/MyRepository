import { useEffect, useState } from 'react'

import { parseRawItems } from 'server/core/Item'
import type { Item, ItemID, Item_raw } from 'server/core/Item'
import type { Tag } from 'server/core/Tag'
import { requestAction } from 'web/api/action'

import type { LibraryViewId } from './display'
import Library from './index'
import ViewModeMenu from './ViewModeMenu'
import { LIBRARY_VIEWS } from './view-registry'
import { orderGalleryChildItems } from './shared/gallery-items'
import { subscribe_item_deletions, subscribe_item_updates } from './shared/item-updates'
import type { CoverClickEvent } from './types'

export default function GalleryItemsView({
  source_item_id,
  quick_tags,
  view_id,
  on_view_change,
  on_back,
  on_open_item,
  on_rename_item,
  on_setup_book_texture,
  on_mark_readed,
  on_rebuild_item_thumb,
  on_delete_item,
  on_toggle_item_tag,
  on_open_related_items,
  on_open_gallery_items,
  on_selected_items_change,
  update_selected_items_tags_ref,
}: {
  source_item_id: ItemID
  quick_tags: Tag[]
  view_id: LibraryViewId
  on_view_change: (view_id: LibraryViewId) => void
  on_back: () => void
  on_open_item: (item: Item, event: CoverClickEvent) => void
  on_rename_item: (item: Item, title: string) => void | Promise<void>
  on_setup_book_texture: (item: Item) => void
  on_mark_readed: (item: Item) => void | Promise<void>
  on_rebuild_item_thumb: (item: Item) => void | Promise<void>
  on_delete_item: (item: Item) => void | Promise<void>
  on_toggle_item_tag: (item: Item, tag: Tag) => void | Promise<void>
  on_open_related_items: (item: Item) => void
  on_open_gallery_items: (item: Item) => void
  on_selected_items_change: (items: Item[]) => void
  update_selected_items_tags_ref: {
    current: ((items: Pick<Item, 'id' | 'tags'>[]) => Promise<boolean>) | null
  }
}) {
  const [source_item, setSourceItem] = useState<Item | null>(null)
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
    let active = true
    setLoading(true)
    setError(null)
    setSourceItem(null)
    setItems([])
    setSelectedIdList([])

    async function load() {
      try {
        const source = await requestAction('getItem', { item_id: source_item_id })
        if (!active) {
          return
        }
        setSourceItem(source)
        const child_ids = Array.isArray(source.original) ? source.original : []
        if (child_ids.length === 0) {
          setLoading(false)
          return
        }
        const raw_children = await requestAction('getItems', child_ids)
        if (!active) {
          return
        }
        const children = parseRawItems(raw_children as unknown as Item_raw[])
        setItems(orderGalleryChildItems(child_ids, children))
        setLoading(false)
      } catch (load_error) {
        console.error('加载 Gallery 子项目失败', load_error)
        if (active) {
          setError('加载 Gallery 子项目失败')
          setLoading(false)
        }
      }
    }

    void load()
    return () => {
      active = false
    }
  }, [reload_key, source_item_id])

  useEffect(() => {
    on_selected_items_change(items.filter(item => selected_id_list.includes(item.id)))
  }, [items, on_selected_items_change, selected_id_list])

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
      mutation_error => console.error('Gallery 子项目操作失败', mutation_error),
    )
  }

  async function toggle_item_tag(item: Item, tag: Tag) {
    const next_tags = item.tags.includes(tag.id)
      ? item.tags.filter(tag_id => tag_id !== tag.id)
      : [...new Set([...item.tags, tag.id])]
    await on_toggle_item_tag(item, tag)
    setItems(current_items => current_items.map(current => (
      current.id === item.id
        ? { ...current, tags: next_tags }
        : current
    )))
  }

  async function update_selected_items_tags(
    new_items: Pick<Item, 'id' | 'tags'>[],
  ): Promise<boolean> {
    try {
      for (const item of new_items) {
        await requestAction('updateItem', {
          id: item.id,
          data: { tags: [...new Set(item.tags)] },
        })
      }
    } catch (update_error) {
      console.error('更新标签失败', update_error)
      window.alert('更新标签失败')
      return false
    }
    const next_tags_by_id = new Map(new_items.map(item => [
      item.id,
      [...new Set(item.tags)],
    ]))
    setItems(current_items => current_items.map(item => {
      const next_tags = next_tags_by_id.get(item.id)
      return next_tags === undefined ? item : { ...item, tags: next_tags }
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

  const title_text = source_item === null
    ? 'Gallery 子项目'
    : `${source_item.title} 的子项目`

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
              : items.length === 0
                ? <div className="related-items-message">这个 Gallery 没有子项目</div>
                : (
                  <div className="related-items-sections">
                    <section className="related-items-section">
                      <Library
                        items={items}
                        quick_tags={quick_tags}
                        selected_id_list={selected_id_list}
                        view_id={view_id}
                        multi_select={false}
                        onClickCover={(event, item_id) => {
                          const item = items.find(current => current.id === item_id)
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
                        onRebuildItemThumb={item => mutate_then_reload(() => on_rebuild_item_thumb(item))}
                        onDeleteItem={item => mutate_then_reload(() => on_delete_item(item))}
                        onOpenRelatedItems={on_open_related_items}
                        onOpenGalleryItems={on_open_gallery_items}
                        onToggleItemTag={(item, tag) => toggle_item_tag(item, tag)}
                        onPrepareItemMenu={prepare_item_menu}
                      />
                    </section>
                  </div>
                )}
      </div>
    </main>
  )
}
