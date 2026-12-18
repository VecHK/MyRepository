import { useRef, type MouseEvent as ReactMouseEvent } from 'react'

import type { ItemID } from 'server/core/Item'

import type { MenuPoint } from '../types'
import { useSelectionClickReporter } from './selection-click-context'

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
  const report_selection_click = useSelectionClickReporter()

  function report_selection_point(event: ReactMouseEvent<HTMLElement>) {
    if (event.detail > 0) {
      report_selection_click?.(item_id, event.clientX, event.clientY)
    }
  }

  function on_pointer_down(event: React.PointerEvent<HTMLElement>) {
    pointer_type_ref.current = event.pointerType
    if (event.button === 2) {
      event.preventDefault()
      on_open_context_menu({
        x: event.clientX,
        y: event.clientY,
      })
    }
  }

  function on_context_menu(event: React.MouseEvent<HTMLElement>) {
    event.preventDefault()
  }

  function on_click(event: ReactMouseEvent<HTMLElement>) {
    if (pointer_type_ref.current === 'touch') {
      if (multi_select) {
        report_selection_point(event)
        on_toggle_select(item_id)
      } else {
        open_item()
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
    onClick: on_click,
    onDoubleClick: on_double_click,
    onContextMenu: on_context_menu,
  }
}
