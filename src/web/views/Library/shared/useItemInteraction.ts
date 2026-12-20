import {
  useEffect,
  useRef,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'

import type { ItemID } from 'server/core/Item'

import type { MenuPoint } from '../types'

const TOUCH_LONG_PRESS_MS = 600
const TOUCH_LONG_PRESS_MOVE_TOLERANCE_PX = 10
const RIGHT_MOUSE_BUTTON = 2

export function useItemInteraction({
  item_id,
  multi_select,
  open_item,
  on_select_only,
  on_toggle_select,
  on_open_context_menu,
  item_drag_enabled = false,
  drag_source_allowed = true,
  on_drag_start,
}: {
  item_id: ItemID
  multi_select: boolean
  open_item: () => void
  on_select_only: (item_id: ItemID) => void
  on_toggle_select: (item_id: ItemID) => void
  on_open_context_menu: (point: MenuPoint) => void
  item_drag_enabled?: boolean
  drag_source_allowed?: boolean
  on_drag_start?: (event: ReactDragEvent<HTMLElement>) => void
}) {
  const pointer_type_ref = useRef<string>('mouse')
  const long_press_timer_ref = useRef<number | null>(null)
  const touch_start_ref = useRef<{ x: number; y: number } | null>(null)
  const suppress_click_ref = useRef(false)
  const pointer_down_target_ref = useRef<EventTarget | null>(null)

  function clear_long_press() {
    if (long_press_timer_ref.current !== null) {
      window.clearTimeout(long_press_timer_ref.current)
      long_press_timer_ref.current = null
    }
  }

  useEffect(() => () => {
    clear_long_press()
  }, [])

  function select_from_click() {
    if (multi_select) {
      on_toggle_select(item_id)
    } else {
      on_select_only(item_id)
    }
  }

  function on_pointer_down(event: ReactPointerEvent<HTMLElement>) {
    pointer_type_ref.current = event.pointerType
    suppress_click_ref.current = false
    pointer_down_target_ref.current = event.target
    if (event.button === RIGHT_MOUSE_BUTTON) {
      event.preventDefault()
      on_open_context_menu({
        x: event.clientX,
        y: event.clientY,
      })
    }
    const target = event.target
    const on_interactive_child = (
      target instanceof Element
      && target.closest('button, a, [role="button"]') !== null
    )
    if (
      event.pointerType === 'touch'
      && event.button === 0
      && event.isPrimary
      && !on_interactive_child
    ) {
      suppress_click_ref.current = false
      touch_start_ref.current = {
        x: event.clientX,
        y: event.clientY,
      }
      clear_long_press()
      long_press_timer_ref.current = window.setTimeout(() => {
        long_press_timer_ref.current = null
        const start = touch_start_ref.current
        if (start === null) {
          return
        }
        touch_start_ref.current = null
        suppress_click_ref.current = true
        select_from_click()
      }, TOUCH_LONG_PRESS_MS)
    }
  }

  function on_pointer_move(event: ReactPointerEvent<HTMLElement>) {
    const start = touch_start_ref.current
    if (start === null) {
      return
    }
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > TOUCH_LONG_PRESS_MOVE_TOLERANCE_PX) {
      clear_long_press()
      touch_start_ref.current = null
    }
  }

  function on_pointer_up() {
    clear_long_press()
    touch_start_ref.current = null
  }

  function on_pointer_cancel() {
    clear_long_press()
    touch_start_ref.current = null
    suppress_click_ref.current = false
  }

  function on_context_menu(event: React.MouseEvent<HTMLElement>) {
    event.preventDefault()
  }

  function on_drag_start_handler(event: ReactDragEvent<HTMLElement>) {
    const target = pointer_down_target_ref.current
    if (
      !item_drag_enabled
      || !drag_source_allowed
      || (
        target instanceof Element
        && target.closest('button, a, input, textarea, select, [role="button"], [contenteditable="true"]') !== null
      )
    ) {
      event.preventDefault()
      return
    }
    on_drag_start?.(event)
  }

  function on_click(event: ReactMouseEvent<HTMLElement>) {
    if (pointer_type_ref.current === 'touch') {
      if (suppress_click_ref.current) {
        suppress_click_ref.current = false
        return
      }
      if (multi_select) {
        on_toggle_select(item_id)
      } else {
        on_open_context_menu({
          x: event.clientX,
          y: event.clientY,
        })
      }
      return
    }

    if (event.metaKey || event.ctrlKey || multi_select) {
      on_toggle_select(item_id)
    } else {
      on_select_only(item_id)
    }
  }

  function on_double_click(event: ReactMouseEvent<HTMLElement>) {
    if (pointer_type_ref.current === 'touch') {
      return
    }
    event.preventDefault()
    open_item()
  }

  return {
    draggable: item_drag_enabled && drag_source_allowed ? true : undefined,
    onDragStart: item_drag_enabled ? on_drag_start_handler : undefined,
    onPointerDown: on_pointer_down,
    onPointerMove: on_pointer_move,
    onPointerUp: on_pointer_up,
    onPointerCancel: on_pointer_cancel,
    onClick: on_click,
    onDoubleClick: on_double_click,
    onContextMenu: on_context_menu,
  }
}
