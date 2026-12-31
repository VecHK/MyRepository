import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { createPortal } from 'react-dom'

import { viewedAt } from '../../../../shared/attributes'
import type { Item } from '../../../../shared/item'
import type { MenuPoint } from '../types'
import LayoutDialog from '../../../components/LayoutDialog'
import { computeDeleteConfirmPosition } from './delete-confirm-position'
import { viewedAtInputIsValid, viewedAtInputTimestamp, viewedAtInputValue } from './viewed-time'
import './ItemRenamePopover.scss'

export default function ItemViewedAtPopover({
  item,
  point,
  on_submit,
  on_cancel,
}: {
  item: Pick<Item, 'attributes'>
  point: MenuPoint
  on_submit: (viewed_at: number | null) => void
  on_cancel: () => void
}) {
  const input_id = useId()
  const popover_ref = useRef<HTMLDivElement>(null)
  const input_ref = useRef<HTMLInputElement>(null)
  const cancel_ref = useRef<HTMLButtonElement>(null)
  const previous_focus_ref = useRef<HTMLElement | null>(null)
  const [value, setValue] = useState(() => viewedAtInputValue(viewedAt(item.attributes), Date.now()))
  const timestamp = viewedAtInputTimestamp(value)
  const valid = viewedAtInputIsValid(value)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)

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
      input_ref.current?.focus({ preventScroll: true })
    }, 0)
    return () => window.clearTimeout(timer)
  }, [])

  useLayoutEffect(() => {
    const popover = popover_ref.current
    if (popover === null) return
    function update_position() {
      if (popover === null) return
      const cancel = cancel_ref.current
      if (cancel === null) return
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
      if (popover_ref.current?.contains(event.target as Node)) return
      on_cancel()
    }
    function on_key_down(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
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
      className="item-viewed-popover"
      role="dialog"
      aria-modal="true"
      aria-label="设定已读"
      style={style}
      onClick={event => event.stopPropagation()}
      onPointerDown={event => event.stopPropagation()}
    >
      <form
        className="item-viewed-form"
        onSubmit={event => {
          event.preventDefault()
          if (!valid) return
          on_submit(timestamp)
        }}
      >
        <label className="item-viewed-field" htmlFor={input_id}>
          <span>已读时间</span>
          <input
            ref={input_ref}
            id={input_id}
            className="item-viewed-input"
            type="datetime-local"
            value={value}
            aria-invalid={!valid}
            onChange={event => setValue(event.currentTarget.value)}
          />
          <span className="item-viewed-hint">留空则取消已读</span>
        </label>
        <div className="item-viewed-actions">
          <button
            type="submit"
            className="item-rename-confirm"
            aria-label="确认设定已读"
            title="确认"
            disabled={!valid}
          >✓</button>
          <button
            ref={cancel_ref}
            type="button"
            className="item-rename-cancel"
            aria-label="取消设定已读"
            title="取消"
            onClick={on_cancel}
          >✕</button>
        </div>
      </form>
    </LayoutDialog>,
    document.body,
  )
}
