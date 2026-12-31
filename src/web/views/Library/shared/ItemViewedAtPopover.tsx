import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'

import { viewedAt } from '../../../../shared/attributes'
import type { Item } from '../../../../shared/item'
import type { MenuPoint } from '../types'
import LayoutDialog from '../../../components/LayoutDialog'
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
  const previous_focus_ref = useRef<HTMLElement | null>(null)
  const [value, setValue] = useState(() => viewedAtInputValue(viewedAt(item.attributes), Date.now()))
  const timestamp = viewedAtInputTimestamp(value)
  const valid = viewedAtInputIsValid(value)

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

  return createPortal(
    <LayoutDialog
      ref={popover_ref}
      mode="fixed"
      showRule={{ scene: 'show-on-no' }}
      anchorPoint={point}
      className="item-viewed-popover"
      role="dialog"
      aria-modal="true"
      aria-label="设定已读"
      onClick={event => event.stopPropagation()}
      onPointerDown={event => event.stopPropagation()}
      onAction={action => {
        if (action === 'no') {
          on_cancel()
        }
      }}
      noLabel="取消设定已读"
      actions={{
        scene: 'actions',
        actions: [
          {
            type: 'custom',
            node: (
              <button
                type="button"
                className="item-rename-confirm"
                aria-label="确认设定已读"
                title="确认"
                disabled={!valid}
                onClick={() => {
                  if (!valid) return
                  on_submit(timestamp)
                }}
              >✓</button>
            ),
          },
          { type: 'no' },
        ],
      }}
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
      </form>
    </LayoutDialog>,
    document.body,
  )
}
