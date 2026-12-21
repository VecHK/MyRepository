import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { createPortal } from 'react-dom'

import type { Item } from '../../../../shared/item'

import type { MenuPoint } from '../types'
import { useConfirmActionArm } from './confirm-action-arm'
import { computePopoverPosition } from './menu-position'
import './ItemRenamePopover.scss'

export default function ItemRenamePopover({
  item,
  point,
  on_submit,
  on_cancel,
}: {
  item: Item
  point: MenuPoint
  on_submit: (title: string) => void
  on_cancel: () => void
}) {
  const popover_ref = useRef<HTMLFormElement>(null)
  const input_ref = useRef<HTMLInputElement>(null)
  const previous_focus_ref = useRef<HTMLElement | null>(null)
  const [title, setTitle] = useState(item.title)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)
  const { is_armed, restart: restart_confirm_arm } = useConfirmActionArm(
    position !== null,
    `${item.id}:${point.x}:${point.y}`,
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
    // The click that opened this popover may finish its native focus handling
    // after React's effects, moving focus back to <body>. Re-focus in the next
    // task so it sticks after that event has completed.
    const timer = window.setTimeout(() => {
      input_ref.current?.focus({ preventScroll: true })
      input_ref.current?.select()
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
      const next = computePopoverPosition({
        trigger: {
          top: point.y,
          left: point.x,
          right: point.x,
          bottom: point.y,
          width: 0,
          height: 0,
        },
        panel: popover.getBoundingClientRect(),
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
        },
        preferred_side: 'top',
        gap: 8,
      })
      setPosition(current => (
        current !== null
        && current.left === next.left
        && current.top === next.top
          ? current
          : { left: next.left, top: next.top }
      ))
    }
    update_position()
    window.addEventListener('resize', update_position)
    window.addEventListener('scroll', update_position, true)
    return () => {
      window.removeEventListener('resize', update_position)
      window.removeEventListener('scroll', update_position, true)
    }
  }, [point.x, point.y])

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
      on_cancel()
    }
    document.addEventListener('pointerdown', on_pointer_down, true)
    window.addEventListener('keydown', on_key_down)
    return () => {
      document.removeEventListener('pointerdown', on_pointer_down, true)
      window.removeEventListener('keydown', on_key_down)
    }
  }, [on_cancel])

  const trimmed = title.trim()
  const style: CSSProperties = position === null
    ? { visibility: 'hidden' }
    : { left: position.left, top: position.top }

  function submit() {
    if (!is_armed) {
      restart_confirm_arm()
      return
    }
    if (trimmed === '') {
      return
    }
    if (trimmed === item.title) {
      on_cancel()
      return
    }
    on_submit(trimmed)
  }

  return createPortal(
    <form
      ref={popover_ref}
      className="item-rename-popover"
      role="dialog"
      aria-modal="true"
      aria-label="重新命名"
      style={style}
      onSubmit={event => {
        event.preventDefault()
        submit()
      }}
      onClick={event => event.stopPropagation()}
      onPointerDown={event => event.stopPropagation()}
    >
      <input
        ref={input_ref}
        className="item-rename-input"
        type="text"
        value={title}
        aria-label="新标题"
        autoComplete="off"
        spellCheck={false}
        onChange={event => setTitle(event.currentTarget.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && event.nativeEvent.isComposing) {
            event.preventDefault()
          }
        }}
      />
      <button
        type="submit"
        className="item-rename-confirm"
        aria-label="确认重新命名"
        aria-disabled={!is_armed}
        title="确认"
        disabled={trimmed === ''}
      >✓</button>
      <button
        type="button"
        className="item-rename-cancel"
        aria-label="取消重新命名"
        title="取消"
        onClick={on_cancel}
      >✕</button>
    </form>,
    document.body,
  )
}
