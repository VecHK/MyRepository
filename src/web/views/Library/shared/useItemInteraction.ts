import {
  useEffect,
  useRef,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'

import type { ItemID } from 'server/core/Item'

import type { MenuPoint } from '../types'
import { useSelectionClickReporter } from './selection-click-context'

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
}: {
  item_id: ItemID
  multi_select: boolean
  open_item: () => void
  on_select_only: (item_id: ItemID) => void
  on_toggle_select: (item_id: ItemID) => void
  on_open_context_menu: (point: MenuPoint) => void
}) {
  const pointer_type_ref = useRef<string>('mouse')
  const long_press_timer_ref = useRef<number | null>(null)
  const touch_start_ref = useRef<{ x: number; y: number } | null>(null)
  const suppress_click_ref = useRef(false)
  const report_selection_click = useSelectionClickReporter()

  function clear_long_press() {
    if (long_press_timer_ref.current !== null) {
      window.clearTimeout(long_press_timer_ref.current)
      long_press_timer_ref.current = null
    }
  }

  useEffect(() => () => {
    clear_long_press()
  }, [])

  function report_selection_point(event: ReactMouseEvent<HTMLElement>) {
    if (event.detail > 0) {
      report_selection_click?.(item_id, event.clientX, event.clientY)
    }
  }

  function select_from_click(point: { x: number; y: number }) {
    report_selection_click?.(item_id, point.x, point.y)
    if (multi_select) {
      on_toggle_select(item_id)
    } else {
      on_select_only(item_id)
    }
  }

  function on_pointer_down(event: ReactPointerEvent<HTMLElement>) {
    pointer_type_ref.current = event.pointerType
    suppress_click_ref.current = false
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
        select_from_click(start)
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

  function on_click(event: ReactMouseEvent<HTMLElement>) {
    if (pointer_type_ref.current === 'touch') {
      if (suppress_click_ref.current) {
        suppress_click_ref.current = false
        return
      }
      if (multi_select) {
        report_selection_point(event)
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
      report_selection_point(event)
      on_toggle_select(item_id)
    } else {
      report_selection_point(event)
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
    onPointerDown: on_pointer_down,
    onPointerMove: on_pointer_move,
    onPointerUp: on_pointer_up,
    onPointerCancel: on_pointer_cancel,
    onClick: on_click,
    onDoubleClick: on_double_click,
    onContextMenu: on_context_menu,
  }
}
