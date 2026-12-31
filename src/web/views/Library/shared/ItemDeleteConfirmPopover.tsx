import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
} from 'react'
import { createPortal } from 'react-dom'

import type { MenuPoint } from '../types'
import LayoutDialog from '../../../components/LayoutDialog'
import { useConfirmActionArm } from './confirm-action-arm'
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
  const previous_focus_ref = useRef<HTMLElement | null>(null)
  const { is_armed, restart: restart_confirm_arm } = useConfirmActionArm(
    true,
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

  return createPortal(
    <LayoutDialog
      ref={popover_ref}
      mode="fixed"
      showRule={{ scene: 'show-on-no' }}
      anchorPoint={point}
      className="item-delete-popover"
      role="alertdialog"
      aria-modal="true"
      aria-label={`确认${action_label}`}
      aria-describedby={message_id}
      onClick={event => event.stopPropagation()}
      onPointerDown={event => event.stopPropagation()}
      onAction={action => {
        if (action === 'no') {
          on_cancel()
        }
      }}
      noLabel={`取消${action_label}`}
      actions={{
        scene: 'actions',
        actions: [
          {
            type: 'custom',
            node: (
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
            ),
          },
          { type: 'no' },
        ],
      }}
    >
      <div id={message_id} className="item-delete-message">{message}</div>
    </LayoutDialog>,
    document.body,
  )
}
