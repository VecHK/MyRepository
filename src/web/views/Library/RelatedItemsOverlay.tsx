import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { parseRawItems } from 'server/core/Item'
import type { Item, ItemID, Item_raw } from 'server/core/Item'
import type { FilterGroup } from 'server/core/ItemPool'
import type { Tag, TagID } from 'server/core/Tag'
import { requestAction } from 'web/api/action'

import { withContentPolicyFilter } from '../../content-policy'
import type { LibraryViewId } from './display'
import Library from './index'
import ViewModeMenu from './ViewModeMenu'
import { LIBRARY_VIEWS } from './view-registry'
import type { CoverClickEvent } from './types'
import { useLibraryTagInfo } from './shared/useLibraryTagInfo'
import {
  buildRelatedItemsFilterGroups,
  getItemRelatedTagIds,
} from './shared/related-items'

const RELATED_ITEMS_PAGE_SIZE = 100

export default function RelatedItemsOverlay({
  source_item_id,
  quick_tags,
  content_filter,
  view_id,
  on_view_change,
  on_close,
  on_open_item,
  on_rename_item,
  on_setup_book_texture,
  on_mark_readed,
  on_rebuild_item_thumb,
  on_delete_item,
  on_toggle_item_tag,
  on_open_related_items,
}: {
  source_item_id: ItemID
  quick_tags: Tag[]
  content_filter: FilterGroup | null
  view_id: LibraryViewId
  on_view_change: (view_id: LibraryViewId) => void
  on_close: () => void
  on_open_item: (item: Item, event: CoverClickEvent) => void
  on_rename_item: (item: Item) => void | Promise<void>
  on_setup_book_texture: (item: Item) => void
  on_mark_readed: (item: Item) => void | Promise<void>
  on_rebuild_item_thumb: (item: Item) => void | Promise<void>
  on_delete_item: (item: Item) => void | Promise<void>
  on_toggle_item_tag: (item: Item, tag: Tag) => void | Promise<void>
  on_open_related_items: (item: Item) => void
}) {
  const tag_info = useLibraryTagInfo()
  const title_id = useId()
  const close_ref = useRef<HTMLButtonElement>(null)
  const [source_item, setSourceItem] = useState<Item | null>(null)
  const [related_tag_ids, setRelatedTagIds] = useState<TagID[]>([])
  const [items, setItems] = useState<Item[]>([])
  const [selected_id_list, setSelectedIdList] = useState<ItemID[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reload_key, setReloadKey] = useState(0)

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
        const source = await requestAction('getItem', { item_id: source_item_id })
        if (!active) {
          return
        }
        setSourceItem(source)
        const tag_ids = getItemRelatedTagIds(
          source.tags,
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
    close_ref.current?.focus({ preventScroll: true })
    const previous_overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous_overflow
    }
  }, [])

  useEffect(() => {
    function on_key_down(event: KeyboardEvent) {
      if (event.key !== 'Escape') {
        return
      }
      if (
        document.querySelector('.library-item-menu') !== null ||
        document.querySelector('.library-view-menu') !== null
      ) {
        return
      }
      event.preventDefault()
      on_close()
    }
    document.addEventListener('keydown', on_key_down)
    return () => {
      document.removeEventListener('keydown', on_key_down)
    }
  }, [on_close])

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
    const next_tags = item.tags.includes(tag.id)
      ? item.tags.filter(tag_id => tag_id !== tag.id)
      : [...new Set([...item.tags, tag.id])]
    await on_toggle_item_tag(item, tag)
    setItems(current_items => current_items.flatMap(current => {
      if (current.id !== item.id) {
        return [current]
      }
      if (!next_tags.some(tag_id => related_tag_ids.includes(tag_id))) {
        return []
      }
      return [{ ...current, tags: next_tags }]
    }))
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

  const title_text = source_item === null
    ? '关联项'
    : `“${source_item.title}”的关联项`

  return createPortal(
    <div
      className="related-items-backdrop"
      role="presentation"
      onClick={event => {
        if (event.target === event.currentTarget) {
          on_close()
        }
      }}
    >
      <section
        className="related-items-overlay"
        role="dialog"
        aria-modal="true"
        aria-labelledby={title_id}
      >
        <header className="related-items-header">
          <div className="related-items-heading">
            <h2 id={title_id}>{title_text}</h2>
            <span className="related-items-count">
              {loading
                ? '加载中…'
                : `${items.length} 个项目`}
            </span>
          </div>
          <div className="related-items-header-actions">
            <ViewModeMenu
              views={LIBRARY_VIEWS}
              active_id={view_id}
              on_change={on_view_change}
            />
            <button
              ref={close_ref}
              type="button"
              className="related-items-close"
              aria-label="关闭关联项"
              onClick={on_close}
            >×</button>
          </div>
        </header>
        <div
          className="related-items-body"
          onPointerDown={event => event.stopPropagation()}
          onContextMenu={event => {
            event.preventDefault()
            event.stopPropagation()
          }}
        >
          {loading
            ? <div className="related-items-message">加载中…</div>
            : error !== null
              ? (
                <div className="related-items-message is-error" role="alert">
                  <span>{error}</span>
                  <button type="button" onClick={reload}>重试</button>
                </div>
              )
              : related_tag_ids.length === 0
                ? <div className="related-items-message">这个项目没有关联 tag</div>
                : items.length === 0
                  ? <div className="related-items-message">没有关联项</div>
                  : (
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
                      onRenameItem={item => mutate_then_reload(() => on_rename_item(item))}
                      onSetupBookTexture={on_setup_book_texture}
                      onMarkReaded={item => mutate_then_reload(() => on_mark_readed(item))}
                      onRebuildItemThumb={item => mutate_then_reload(() => on_rebuild_item_thumb(item))}
                      onDeleteItem={item => mutate_then_reload(() => on_delete_item(item))}
                      onOpenRelatedItems={on_open_related_items}
                      onToggleItemTag={(item, tag) => toggle_item_tag(item, tag)}
                      onPrepareItemMenu={prepare_item_menu}
                    />
                  )}
        </div>
      </section>
    </div>,
    document.body,
  )
}
