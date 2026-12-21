import type { CSSProperties } from 'react'

import { useDndContext, useDroppable } from '@dnd-kit/core'
import {
  SortableContext,
  horizontalListSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

import type { Tag, TagID } from '../../../shared/tag'
import {
  getTagColor,
  QUICK_TAG_COLOR_HEX,
} from '../../../shared/quick-tags'

export const QUICK_TAG_SETTING_DROP_ID = 'quick-tag-setting'
export const QUICK_TAG_SORTABLE_PREFIX = 'quick-tag-setting-item:'

export function quickTagSortableId(tag_id: TagID): string {
  return `${QUICK_TAG_SORTABLE_PREFIX}${tag_id}`
}

function QuickTagSettingItem({
  tag,
  disabled,
  drop_before,
  on_remove,
}: {
  tag: Tag
  disabled: boolean
  drop_before: boolean
  on_remove: (tag: Tag) => void
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: quickTagSortableId(tag.id),
    data: { type: 'quick', tag },
    disabled,
  })
  const color = getTagColor(tag.attributes)

  return (
    <div
      ref={setNodeRef}
      className={[
        'quick-tag-setting-item',
        isDragging ? 'is-dragging' : '',
        drop_before ? 'is-drop-before' : '',
      ].filter(Boolean).join(' ')}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
      } as CSSProperties}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        className={`quick-tag-setting-dot ${color === null ? 'is-colorless' : ''}`}
        style={color === null ? undefined : {
          '--tag-color': QUICK_TAG_COLOR_HEX[color],
        } as CSSProperties}
        aria-label={`拖动快捷 tag ${tag.title} 调整顺序`}
        {...attributes}
        {...listeners}
      ></button>
      <button
        type="button"
        className="quick-tag-setting-name"
        title={tag.title}
        aria-label={`拖动快捷 tag ${tag.title} 调整顺序`}
        {...attributes}
        {...listeners}
      >{tag.title}</button>
      <button
        type="button"
        className="quick-tag-setting-remove"
        aria-label={`取消快捷 tag ${tag.title}`}
        disabled={disabled}
        onClick={() => on_remove(tag)}
      >×</button>
    </div>
  )
}

export default function QuickTagSetting({
  quick_tags,
  loading,
  disabled,
  insert_index,
  limit_reached,
  on_remove,
}: {
  quick_tags: Tag[]
  loading: boolean
  disabled: boolean
  insert_index: number | null
  limit_reached: boolean
  on_remove: (tag: Tag) => void
}) {
  const { setNodeRef } = useDroppable({
    id: QUICK_TAG_SETTING_DROP_ID,
    disabled,
  })
  const { active, over } = useDndContext()
  const dragging = active !== null
  const active_type = active?.data.current?.type
  const over_id = over?.id
  const over_quick_setting = (
    over_id === QUICK_TAG_SETTING_DROP_ID ||
    (typeof over_id === 'string' && over_id.startsWith(QUICK_TAG_SORTABLE_PREFIX))
  )
  const show_over = (
    !limit_reached &&
    (insert_index !== null || active_type === 'tag' && over_quick_setting)
  )

  return (
    <section
      ref={setNodeRef}
      className={`quick-tag-setting ${dragging ? 'is-dragging' : ''} ${limit_reached ? 'is-limit' : ''} ${show_over ? 'is-over' : ''}`}
      aria-label="快捷 tag 设置"
    >
      <div className="quick-tag-setting-header">
        <span className="quick-tag-setting-title">快捷标签</span>
        <span className="quick-tag-setting-hint">拖动标签到此处</span>
      </div>
      {limit_reached
        ? (
          <div className="quick-tag-setting-limit" role="alert">
            快捷标签数量超限，不能再添加了
          </div>
        )
        : (
          <div className="quick-tag-setting-list">
            {quick_tags.length === 0
              ? (
                <div className="quick-tag-setting-empty">
                  {loading ? '加载中…' : '将 tag 拖到这里设为快捷标签'}
                </div>
              )
              : (
                <SortableContext
                  items={quick_tags.map(tag => quickTagSortableId(tag.id))}
                  strategy={horizontalListSortingStrategy}
                >
                  {quick_tags.map((tag, index) => (
                    <QuickTagSettingItem
                      key={tag.id}
                      tag={tag}
                      disabled={disabled}
                      drop_before={insert_index === index}
                      on_remove={on_remove}
                    />
                  ))}
                  {insert_index === quick_tags.length && (
                    <div className="quick-tag-setting-insert-end" aria-hidden="true" />
                  )}
                </SortableContext>
              )}
          </div>
        )}
    </section>
  )
}
