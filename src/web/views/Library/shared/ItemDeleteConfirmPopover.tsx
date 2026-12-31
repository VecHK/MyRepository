import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { createPortal } from 'react-dom'

import type { MenuPoint } from '../types'
import LayoutDialog from '../../../components/LayoutDialog'
import { useConfirmActionArm } from './confirm-action-arm'
import { computeDeleteConfirmPosition } from './delete-confirm-position'
import './ItemRenamePopover.scss'

export default function ItemDeleteConfirmPopover({
  point,
  message,
  on_confirm,
  on_cancel,
  action_label = '删除',
}: {
  point: MenuPoint
  message: string
  on_confirm: () => void
  on_cancel: () => void
  action_label?: string
}) {
  const message_id = useId()
  const popover_ref = useRef<HTMLDivElement>(null)
  const confirm_ref = useRef<HTMLButtonElement>(null)
  const cancel_ref = useRef<HTMLButtonElement>(null)
  const previous_focus_ref = useRef<HTMLElement | null>(null)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)
  const { is_armed, restart: restart_confirm_arm } = useConfirmActionArm(
    position !== null,
    `${point.x}:${point.y}:${message}`,
  )

  useLayoutEffect(() => {
    previous_focus_ref.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
    return () => {
      const previous = previous_focus_ref.current
      if (previous !== null && previous.isConnected) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      confirm_ref.current?.focus({ preventScroll: true })
    }, 0)
    return () => window.clearTimeout(timer)
  }, [])

  useLayoutEffect(() => {
    const popover = popover_ref.current
    if (popover === null) {
      return
    }
    function update_position() {
      if (popover === null) {
        return
      }
      const cancel = cancel_ref.current
      if (cancel === null) {
        return
      }
      const { left, top } = computeDeleteConfirmPosition({
        point,
        panel: popover.getBoundingClientRect(),
        cancel: cancel.getBoundingClientRect(),
        viewport: { width: window.innerWidth, height: window.innerHeight },
      })
      setPosition(current => (
        current !== null
        && current.left === left
        && current.top === top
          ? current
          : { left, top }
      ))
    }
    update_position()
    window.addEventListener('resize', update_position)
    window.addEventListener('scroll', update_position, true)
    return () => {
      window.removeEventListener('resize', update_position)
      window.removeEventListener('scroll', update_position, true)
    }
  }, [point])

  useEffect(() => {
    function on_pointer_down(event: PointerEvent) {
      if (popover_ref.current?.contains(event.target as Node)) {
        return
      }
      on_cancel()
    }
    function on_key_down(event: KeyboardEvent) {
      if (event.key !== 'Escape') {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      on_cancel()
    }
    document.addEventListener('pointerdown', on_pointer_down, true)
    window.addEventListener('keydown', on_key_down, true)
    return () => {
      document.removeEventListener('pointerdown', on_pointer_down, true)
      window.removeEventListener('keydown', on_key_down, true)
    }
  }, [on_cancel])

  const style: CSSProperties = position === null
    ? { visibility: 'hidden' }
    : { left: position.left, top: position.top }

  return createPortal(
    <LayoutDialog
      ref={popover_ref}
      mode="fixed"
      className="item-delete-popover"
      role="alertdialog"
      aria-modal="true"
      aria-label={`确认${action_label}`}
      aria-describedby={message_id}
      style={style}
      onClick={event => event.stopPropagation()}
      onPointerDown={event => event.stopPropagation()}
    >
      <div id={message_id} className="item-delete-message">{message}</div>
      <div className="item-delete-actions">
        <button
          ref={confirm_ref}
          type="button"
          className="item-rename-confirm"
          aria-label={`确认${action_label}`}
          aria-disabled={!is_armed}
          title="确认"
          onClick={() => {
            if (!is_armed) {
              restart_confirm_arm()
              return
            }
            on_confirm()
          }}
        >✓</button>
        <button
          ref={cancel_ref}
          type="button"
          className="item-rename-cancel"
          aria-label={`取消${action_label}`}
          title="取消"
          onClick={on_cancel}
        >✕</button>
      </div>
    </LayoutDialog>,
    document.body,
  )
}
