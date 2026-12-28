import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type UIEvent } from 'react'

import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import { arrayMove } from '@dnd-kit/sortable'

import type { Tag, TagID } from '../../../shared/tag'
import { requestAction } from 'web/api/action'
import { useChanges } from '../../api/item-store'
import { useTagSearchPages } from 'web/hooks/useTagSearchPages'
import {
  getQuickTagOrder,
  getTagColor,
  hasReachedQuickTagLimit,
  QUICK_TAG_COLOR_HEX,
  renumberQuickTags,
  sortQuickTags,
  withQuickTagOrder,
} from '../../../shared/quick-tags'
import QuickTagSetting, {
  QUICK_TAG_SETTING_DROP_ID,
  QUICK_TAG_SORTABLE_PREFIX,
  quickTagSortableId,
} from './QuickTagSetting'
import TagInfoBar from './TagInfoBar'
import './index.scss'

const DRAG_ACTIVATION_DISTANCE_PX = 6
const TAG_LIST_LOAD_MORE_THRESHOLD_PX = 160
const TAG_RESULTS_LOAD_MORE_THRESHOLD_PX = 320
const DRAG_CLICK_GUARD_MS = 300

type DragTagType = 'tag' | 'quick'
type DragTagData = { type: DragTagType, tag: Tag }

const pointer_sensor_options = {
  activationConstraint: { distance: DRAG_ACTIVATION_DISTANCE_PX },
}

const quick_tag_collision_detection: CollisionDetection = args => {
  const collisions = pointerWithin(args)
  const active_type = args.active.data.current?.type

  if (active_type === 'tag') {
    return collisions.filter(collision => (
      collision.id === QUICK_TAG_SETTING_DROP_ID
    ))
  }
  if (active_type === 'quick') {
    const item_collisions = collisions.filter(collision => (
      typeof collision.id === 'string' &&
      collision.id.startsWith(QUICK_TAG_SORTABLE_PREFIX)
    ))
    if (item_collisions.length > 0) {
      return item_collisions
    }
    return collisions.filter(collision => (
      collision.id === QUICK_TAG_SETTING_DROP_ID
    ))
  }
  return []
}

function DraggableTagRow({
  tag,
  active,
  disabled,
  on_select,
}: {
  tag: Tag
  active: boolean
  disabled: boolean
  on_select: () => void
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    isDragging,
  } = useDraggable({
    id: `tag-row:${tag.id}`,
    data: { type: 'tag', tag } satisfies DragTagData,
    disabled,
  })
  const color = getTagColor(tag.attributes)

  return (
    <button
      ref={setNodeRef}
      type="button"
      className={`tag-manager-tag-row ${active ? 'active' : ''} ${isDragging ? 'is-dragging' : ''}`}
      title="拖到快捷标签区设为快捷标签"
      {...attributes}
      {...listeners}
      aria-pressed={active}
      onClick={on_select}
    >
      <span
        className={`tag-manager-color-dot ${color === null ? 'is-colorless' : ''}`}
        style={color === null ? undefined : {
          '--tag-color': QUICK_TAG_COLOR_HEX[color],
        } as CSSProperties}
      />
      <span className="tag-manager-tag-name">{tag.title}</span>
    </button>
  )
}

function QuickTagDragPreview({ tag }: { tag: Tag }) {
  const color = getTagColor(tag.attributes)
  return (
    <div className="tag-manager-drag-preview">
      <span
        className={`tag-manager-color-dot ${color === null ? 'is-colorless' : ''}`}
        style={color === null ? undefined : {
          '--tag-color': QUICK_TAG_COLOR_HEX[color],
        } as CSSProperties}
      />
      <span className="tag-manager-drag-preview-name">{tag.title}</span>
    </div>
  )
}

export default function TagManagerView({
  selected_tag_id,
  quick_tags,
  quick_tags_loading,
  on_select_tag,
  on_quick_tags_change,
  on_tag_deleted,
  on_results_scroll_bottom,
  children,
}: {
  selected_tag_id: TagID | null
  quick_tags: Tag[]
  quick_tags_loading: boolean
  on_select_tag: (tag_id: TagID) => void
  on_quick_tags_change: (tags: Tag[]) => void
  on_tag_deleted: (tag_id: TagID) => void
  on_results_scroll_bottom: () => void
  children: ReactNode
}) {
  const search = useTagSearchPages()
  const tagsRevision = useChanges('tags')
  const relationsRevision = useChanges('relations')
  const [selected_tag, setSelectedTag] = useState<Tag | null>(null)
  const [selected_tag_loading, setSelectedTagLoading] = useState(false)
  const [selected_tag_error, setSelectedTagError] = useState<string | null>(null)

  const sensors = useSensors(useSensor(PointerSensor, pointer_sensor_options))
  const [active_drag, setActiveDrag] = useState<DragTagData | null>(null)
  const [drag_quick_tags, setDragQuickTags] = useState<Tag[] | null>(null)
  const [quick_tags_busy, setQuickTagsBusy] = useState(false)
  const [quick_tags_error, setQuickTagsError] = useState<string | null>(null)
  const [quick_tag_insert_index, setQuickTagInsertIndex] = useState<number | null>(null)
  const quick_tag_insert_index_ref = useRef<number | null>(null)
  const drag_pointer_start_ref = useRef<{ x: number, y: number } | null>(null)
  const drag_click_guard_ref = useRef(0)

  useEffect(() => {
    if (selected_tag_id === null) {
      setSelectedTag(null)
      setSelectedTagLoading(false)
      setSelectedTagError(null)
      return
    }
    let active = true
    if (selected_tag?.id !== selected_tag_id) {
      setSelectedTag(null)
      setSelectedTagLoading(true)
    }
    setSelectedTagError(null)
    requestAction('getTag', { tag_id: selected_tag_id })
      .then(tag => {
        if (active) {
          setSelectedTag(tag)
        }
      })
      .catch(error => {
        console.error('加载 tag 失败', error)
        if (active) {
          setSelectedTagError('未找到这个 tag，或加载失败')
        }
      })
      .finally(() => {
        if (active) {
          setSelectedTagLoading(false)
        }
      })
    return () => {
      active = false
    }
  }, [selected_tag_id, tagsRevision, relationsRevision])

  const visible_selected_tag = (
    selected_tag !== null && selected_tag.id === selected_tag_id
  ) ? selected_tag : null

  function on_tag_changed(next_tag: Tag) {
    if (next_tag.id !== selected_tag_id) {
      return
    }
    setSelectedTag(next_tag)
    search.replace_tag(next_tag)
  }

  function on_tag_scroll(event: UIEvent<HTMLDivElement>) {
    const target = event.currentTarget
    if (target.scrollHeight - target.scrollTop - target.clientHeight < TAG_LIST_LOAD_MORE_THRESHOLD_PX) {
      void search.load_more()
    }
  }

  function apply_quick_tags(next_quick_tags: Tag[]) {
    if (selected_tag_id !== null) {
      setSelectedTag(current => {
        if (current === null || current.id !== selected_tag_id) {
          return current
        }
        const next_selected = next_quick_tags.find(tag => tag.id === selected_tag_id)
        if (next_selected !== undefined) {
          return next_selected
        }
        if (getQuickTagOrder(current.attributes) !== null) {
          return {
            ...current,
            attributes: withQuickTagOrder(current.attributes, null),
          }
        }
        return current
      })
    }
    on_quick_tags_change(next_quick_tags)
  }

  async function reload_quick_tags() {
    try {
      apply_quick_tags(await requestAction('getQuickTags'))
    } catch (error) {
      console.warn('重新加载快捷 tag 失败', error)
    }
  }

  async function reorder_quick_tags(ordered: Tag[]) {
    if (quick_tags_busy) {
      return
    }
    const next_quick_tags = renumberQuickTags(ordered)
    const updates = next_quick_tags.filter(tag => {
      const current = quick_tags.find(item => item.id === tag.id)
      return current === undefined ||
        getQuickTagOrder(current.attributes) !== getQuickTagOrder(tag.attributes)
    })
    if (updates.length === 0) {
      setDragQuickTags(null)
      return
    }

    setQuickTagsBusy(true)
    setQuickTagsError(null)
    try {
      for (const tag of updates) {
        const order = getQuickTagOrder(tag.attributes)
        if (order === null) continue
        await requestAction('updateTag', {
          id: tag.id,
          data: { attributes: { quick_tag_order: order } },
        })
      }
      apply_quick_tags(next_quick_tags)
      setDragQuickTags(null)
    } catch (error) {
      console.error('保存快捷 tag 顺序失败', error)
      setQuickTagsError('保存快捷 tag 顺序失败')
      await reload_quick_tags()
      setDragQuickTags(null)
    } finally {
      setQuickTagsBusy(false)
    }
  }

  async function remove_quick_tag(tag: Tag) {
    if (quick_tags_busy) {
      return
    }
    setQuickTagsBusy(true)
    setQuickTagsError(null)
    try {
      const attributes = withQuickTagOrder(tag.attributes, null)
      await requestAction('updateTag', {
        id: tag.id,
        data: { attributes: { quick_tag_order: null } },
      })
      const next_tag = { ...tag, attributes }
      apply_quick_tags(quick_tags.filter(item => item.id !== tag.id))
      search.replace_tag(next_tag)
    } catch (error) {
      console.error('取消快捷 tag 失败', error)
      setQuickTagsError('取消快捷 tag 失败')
      await reload_quick_tags()
    } finally {
      setQuickTagsBusy(false)
    }
  }

  function insertion_index_from_pointer(pointer_x: number, pointer_y: number): number | null {
    const setting = document.querySelector('.quick-tag-setting')
    if (setting === null) {
      return null
    }
    const rect = setting.getBoundingClientRect()
    if (
      pointer_x < rect.left || pointer_x > rect.right ||
      pointer_y < rect.top || pointer_y > rect.bottom
    ) {
      return null
    }
    let index = 0
    for (const item of Array.from(setting.querySelectorAll('.quick-tag-setting-item'))) {
      const item_rect = item.getBoundingClientRect()
      if (pointer_x > item_rect.left + item_rect.width / 2) {
        index += 1
      }
    }
    return index
  }

  function update_quick_tag_insert_index(next_index: number | null) {
    if (quick_tag_insert_index_ref.current === next_index) {
      return
    }
    quick_tag_insert_index_ref.current = next_index
    setQuickTagInsertIndex(next_index)
  }

  function is_quick_tag_add_blocked(tag: Tag): boolean {
    return (
      getQuickTagOrder(tag.attributes) === null &&
      hasReachedQuickTagLimit(quick_tags.length)
    )
  }

  function on_drag_start(event: DragStartEvent) {
    const data = event.active.data.current as DragTagData | undefined
    if (data === undefined || quick_tags_busy || quick_tags_loading) {
      return
    }
    const activator = event.activatorEvent as Partial<
      Pick<PointerEvent, 'clientX' | 'clientY'>
    >
    drag_pointer_start_ref.current = (
      typeof activator.clientX === 'number' &&
      typeof activator.clientY === 'number'
    ) ? { x: activator.clientX, y: activator.clientY } : null
    setActiveDrag(data)
    setQuickTagsError(null)
    update_quick_tag_insert_index(null)
    if (data.type === 'quick') {
      setDragQuickTags(quick_tags)
    } else {
      setDragQuickTags(quick_tags.filter(tag => tag.id !== data.tag.id))
    }
  }

  function on_drag_move(event: DragMoveEvent) {
    const data = event.active.data.current as DragTagData | undefined
    if (data?.type !== 'tag') {
      return
    }
    if (is_quick_tag_add_blocked(data.tag)) {
      update_quick_tag_insert_index(null)
      return
    }
    const start = drag_pointer_start_ref.current
    if (start === null) {
      update_quick_tag_insert_index(null)
      return
    }
    update_quick_tag_insert_index(insertion_index_from_pointer(
      start.x + event.delta.x,
      start.y + event.delta.y,
    ))
  }

  function on_drag_over(event: DragOverEvent) {
    const data = event.active.data.current as DragTagData | undefined
    if (data?.type !== 'quick' || event.over === null) {
      return
    }
    const over_id = event.over.id
    if (
      typeof over_id !== 'string' ||
      !over_id.startsWith(QUICK_TAG_SORTABLE_PREFIX)
    ) {
      return
    }
    setDragQuickTags(current => {
      if (current === null) {
        return current
      }
      const from_index = current.findIndex(tag => (
        quickTagSortableId(tag.id) === event.active.id
      ))
      const to_index = current.findIndex(tag => (
        quickTagSortableId(tag.id) === over_id
      ))
      if (from_index === -1 || to_index === -1 || from_index === to_index) {
        return current
      }
      return arrayMove(current, from_index, to_index)
    })
  }

  function on_drag_end(event: DragEndEvent) {
    const data = event.active.data.current as DragTagData | undefined
    const insert_index = quick_tag_insert_index_ref.current
    setActiveDrag(null)
    update_quick_tag_insert_index(null)
    drag_pointer_start_ref.current = null
    drag_click_guard_ref.current = Date.now() + DRAG_CLICK_GUARD_MS

    if (data === undefined) {
      setDragQuickTags(null)
      return
    }
    if (data.type === 'tag' && is_quick_tag_add_blocked(data.tag)) {
      setDragQuickTags(null)
      return
    }
    const over_id = event.over?.id
    const in_quick_area = (
      over_id === QUICK_TAG_SETTING_DROP_ID ||
      (typeof over_id === 'string' && over_id.startsWith(QUICK_TAG_SORTABLE_PREFIX))
    )

    if (data.type === 'tag') {
      const base_quick_tags = drag_quick_tags ?? quick_tags.filter(tag => (
        tag.id !== data.tag.id
      ))
      const target_index = insert_index ?? (
        in_quick_area ? base_quick_tags.length : null
      )
      if (target_index === null) {
        setDragQuickTags(null)
        return
      }
      const index = Math.min(Math.max(target_index, 0), base_quick_tags.length)
      const next_quick_tags = [
        ...base_quick_tags.slice(0, index),
        data.tag,
        ...base_quick_tags.slice(index),
      ]
      setDragQuickTags(next_quick_tags)
      void reorder_quick_tags(next_quick_tags)
      return
    }

    if (!in_quick_area || drag_quick_tags === null) {
      setDragQuickTags(null)
      return
    }
    void reorder_quick_tags(drag_quick_tags)
  }

  function on_drag_cancel() {
    setActiveDrag(null)
    setDragQuickTags(null)
    update_quick_tag_insert_index(null)
    drag_pointer_start_ref.current = null
    drag_click_guard_ref.current = Date.now() + DRAG_CLICK_GUARD_MS
  }

  const displayed_quick_tags = drag_quick_tags ?? quick_tags
  const quick_tag_drag_disabled = quick_tags_busy || quick_tags_loading
  const quick_tag_limit_reached = (
    active_drag !== null &&
    active_drag.type === 'tag' &&
    is_quick_tag_add_blocked(active_drag.tag)
  )

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={quick_tag_collision_detection}
      onDragStart={on_drag_start}
      onDragMove={on_drag_move}
      onDragOver={on_drag_over}
      onDragEnd={on_drag_end}
      onDragCancel={on_drag_cancel}
    >
      <main className="tag-manager-view">
        <aside className="tag-manager-left-area">
          <div className="tag-manager-list">
            <div className="tag-manager-search">
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              >
                <circle cx="11" cy="11" r="6.5" />
                <path d="m16 16 4 4" />
              </svg>
              <input
                type="search"
                aria-label="搜索 tag"
                placeholder="搜索 tag…"
                value={search.query}
                onChange={event => search.setQuery(event.target.value)}
              />
            </div>

            {search.error !== null && (
              <div className="tag-manager-search-error" role="alert">
                <span>{search.error}</span>
                <button type="button" onClick={search.retry}>重试</button>
              </div>
            )}

            <div className="tag-manager-tag-list" onScroll={on_tag_scroll}>
              {search.loading
                ? <div className="tag-manager-list-message">加载中…</div>
                : search.tags.length === 0
                  ? <div className="tag-manager-list-message">没有找到 tag</div>
                  : search.tags.map(tag => (
                    <DraggableTagRow
                      key={tag.id}
                      tag={tag}
                      active={selected_tag_id === tag.id}
                      disabled={quick_tag_drag_disabled}
                      on_select={() => {
                        if (Date.now() < drag_click_guard_ref.current) {
                          return
                        }
                        if (selected_tag_id !== tag.id) {
                          on_select_tag(tag.id)
                        }
                      }}
                    />
                  ))}
              {!search.loading && search.tags.length > 0 && (
                search.has_more || search.loading_more
                  ? (
                    <button
                      type="button"
                      className="tag-manager-load-more"
                      disabled={search.loading_more}
                      onClick={() => { void search.load_more() }}
                    >{search.loading_more ? '加载中…' : '加载更多'}</button>
                  )
                  : <div className="tag-manager-list-end">已加载全部 tag</div>
              )}
            </div>
          </div>

          <QuickTagSetting
            quick_tags={displayed_quick_tags}
            loading={quick_tags_loading}
            disabled={quick_tag_drag_disabled}
            insert_index={active_drag?.type === 'tag' ? quick_tag_insert_index : null}
            limit_reached={quick_tag_limit_reached}
            on_remove={tag => { void remove_quick_tag(tag) }}
          />
          {quick_tags_error !== null && (
            <div className="quick-tag-setting-error" role="alert">
              {quick_tags_error}
            </div>
          )}
        </aside>

        <section className="tag-manager-detail">
          {selected_tag_id === null
            ? <div className="tag-manager-detail-empty">从左侧选择一个 tag</div>
            : selected_tag_error !== null
              ? <div className="tag-manager-detail-empty is-error">{selected_tag_error}</div>
              : selected_tag_loading || visible_selected_tag === null
                ? <div className="tag-manager-detail-empty">加载中…</div>
                : (
                  <>
                    <TagInfoBar
                      key={visible_selected_tag.id}
                      tag={visible_selected_tag}
                      quick_tags={quick_tags}
                      on_tag_changed={on_tag_changed}
                      on_quick_tags_change={on_quick_tags_change}
                      on_tag_deleted={tag_id => {
                        search.remove_tag(tag_id)
                        on_tag_deleted(tag_id)
                      }}
                    />
                    <div
                      className="tag-manager-results"
                      onScroll={event => {
                        const target = event.currentTarget
                        if (target.scrollHeight - target.scrollTop - target.clientHeight < TAG_RESULTS_LOAD_MORE_THRESHOLD_PX) {
                          on_results_scroll_bottom()
                        }
                      }}
                    >{children}</div>
                  </>
                )
          }
        </section>
      </main>
      <DragOverlay dropAnimation={null}>
        {active_drag !== null ? <QuickTagDragPreview tag={active_drag.tag} /> : null}
      </DragOverlay>
    </DndContext>
  )
}
