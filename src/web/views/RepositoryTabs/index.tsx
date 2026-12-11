import { useRef, type PointerEvent as ReactPointerEvent } from 'react'

import type { ItemID } from 'server/core/Item'
import type { RepositoryTab } from './tab-data'
import './index.scss'

type Props = {
  tabs: RepositoryTab[]
  active_id: ItemID | null
  loading: boolean
  on_select: (tab_id: ItemID) => void
  on_add: () => void
  on_delete: (tab: RepositoryTab) => void
}

const LONG_PRESS_DELAY = 600

function RepositoryTabButton({
  tab,
  active,
  deletable,
  on_select,
  on_delete,
}: {
  tab: RepositoryTab
  active: boolean
  deletable: boolean
  on_select: () => void
  on_delete: () => void
}) {
  const long_press_timer_ref = useRef<number | null>(null)
  const touch_start_ref = useRef<{ x: number, y: number } | null>(null)
  const suppress_click_ref = useRef(false)

  function clearLongPress() {
    if (long_press_timer_ref.current !== null) {
      window.clearTimeout(long_press_timer_ref.current)
      long_press_timer_ref.current = null
    }
  }

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (!deletable || event.pointerType !== 'touch') {
      return
    }
    touch_start_ref.current = {
      x: event.clientX,
      y: event.clientY,
    }
    long_press_timer_ref.current = window.setTimeout(() => {
      long_press_timer_ref.current = null
      suppress_click_ref.current = true
      window.setTimeout(() => {
        suppress_click_ref.current = false
      }, 800)
      on_delete()
    }, LONG_PRESS_DELAY)
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const start = touch_start_ref.current
    if (start === null) {
      return
    }
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) {
      clearLongPress()
      touch_start_ref.current = null
    }
  }

  function onPointerUp() {
    clearLongPress()
    touch_start_ref.current = null
  }

  function onPointerCancel() {
    clearLongPress()
    touch_start_ref.current = null
  }

  function onClick() {
    if (suppress_click_ref.current) {
      suppress_click_ref.current = false
      return
    }
    on_select()
  }

  return (
    <div
      className={`repository-tab ${active ? 'active' : ''}`}
      role="button"
      tabIndex={0}
      onClick={onClick}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onKeyDown={event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          on_select()
        }
      }}
    >
      <span className="repository-tab-name">
        {tab.name}
      </span>

      {
        deletable && (
          <button
            type="button"
            className="repository-tab-close"
            aria-label={`删除标签页 ${tab.name}`}
            onPointerDown={event => event.stopPropagation()}
            onPointerUp={event => event.stopPropagation()}
            onKeyDown={event => event.stopPropagation()}
            onClick={event => {
              event.stopPropagation()
              on_delete()
            }}
          >×</button>
        )
      }
    </div>
  )
}

export default function RepositoryTabs({
  tabs,
  active_id,
  loading,
  on_select,
  on_add,
  on_delete,
}: Props) {
  const can_delete = tabs.length >= 2

  return (
    <div className="repository-tabs">
      {tabs.map(tab => (
        <RepositoryTabButton
          key={tab.id}
          tab={tab}
          active={active_id === tab.id}
          deletable={can_delete}
          on_select={() => on_select(tab.id)}
          on_delete={() => on_delete(tab)}
        />
      ))}

      <button
        type="button"
        className="repository-tab-add"
        aria-label="新增标签页"
        disabled={loading}
        onClick={on_add}
      >+</button>
    </div>
  )
}
