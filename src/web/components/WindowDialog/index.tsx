import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'
import useDisableScroll from 'web/hooks/useDisableScroll'
import Button from '../Button'

import {
  appAlert,
  appConfirm,
  appPrompt,
  clampDialogPosition,
  useWindowDialogStore,
  type AppAlertOptions,
  type AppConfirmOptions,
  type AppConfirmTone,
  type WindowDialogEntry,
  type AppPromptOptions,
} from './store'
import './WindowDialog.scss'

export {
  appAlert,
  appConfirm,
  appPrompt,
  type AppAlertOptions,
  type AppConfirmOptions,
  type AppConfirmTone,
  type AppPromptOptions,
}

const DRAG_BODY_CLASS = 'is-window-dialog-dragging'

function WindowDialogModal({
  entry,
  onConfirm,
  onCancel,
}: {
  entry: WindowDialogEntry
  onConfirm: (inputValue?: string) => void
  onCancel: () => void
}) {
  const title_id = useId()
  const message_id = useId()
  const window_ref = useRef<HTMLDivElement>(null)
  const input_ref = useRef<HTMLInputElement>(null)
  const confirm_btn_ref = useRef<HTMLButtonElement>(null)
  const drag_ref = useRef<{
    pointer_id: number
    start_x: number
    start_y: number
    start_left: number
    start_top: number
  } | null>(null)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)
  const [is_dragging, setIsDragging] = useState(false)
  const [input_value, setInputValue] = useState(
    entry.kind === 'prompt' ? entry.defaultValue : '',
  )

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (entry.kind === 'prompt') {
        input_ref.current?.focus({ preventScroll: true })
        input_ref.current?.select()
      } else {
        confirm_btn_ref.current?.focus({ preventScroll: true })
      }
    }, 0)
    return () => window.clearTimeout(timer)
  }, [entry.kind])

  useEffect(() => {
    if (!is_dragging) {
      return
    }
    document.body.classList.add(DRAG_BODY_CLASS)
    return () => document.body.classList.remove(DRAG_BODY_CLASS)
  }, [is_dragging])

  useEffect(() => {
    if (position === null) {
      return
    }
    function on_resize() {
      const node = window_ref.current
      if (node === null) {
        return
      }
      const rect = node.getBoundingClientRect()
      setPosition(current => {
        if (current === null) {
          return null
        }
        const next = clampDialogPosition(
          { width: rect.width, height: rect.height },
          { width: window.innerWidth, height: window.innerHeight },
          current.left,
          current.top,
        )
        return next.left === current.left && next.top === current.top
          ? current
          : next
      })
    }
    window.addEventListener('resize', on_resize)
    return () => window.removeEventListener('resize', on_resize)
  }, [position])

  useEffect(() => {
    function on_key_down(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopImmediatePropagation()
        onCancel()
        return
      }
      if (event.key !== 'Tab') {
        return
      }
      const root = window_ref.current
      if (root === null) {
        return
      }
      const focusables = Array.from(
        root.querySelectorAll<HTMLElement>(
          'input:not(:disabled), button:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ),
      )
      if (focusables.length === 0) {
        event.preventDefault()
        event.stopImmediatePropagation()
        root.focus({ preventScroll: true })
        return
      }
      const active = document.activeElement
      const current_index = active instanceof HTMLElement
        ? focusables.indexOf(active)
        : -1
      const direction = event.shiftKey ? -1 : 1
      const next_index = current_index === -1
        ? (event.shiftKey ? focusables.length - 1 : 0)
        : (current_index + direction + focusables.length) % focusables.length
      event.preventDefault()
      event.stopImmediatePropagation()
      focusables[next_index]?.focus({ preventScroll: true })
    }
    window.addEventListener('keydown', on_key_down, true)
    return () => window.removeEventListener('keydown', on_key_down, true)
  }, [onCancel])

  function on_titlebar_pointer_down(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !event.isPrimary) {
      return
    }
    const target = event.target
    if (target instanceof Element && target.closest('button') !== null) {
      return
    }
    const node = window_ref.current
    if (node === null) {
      return
    }
    const rect = node.getBoundingClientRect()
    drag_ref.current = {
      pointer_id: event.pointerId,
      start_x: event.clientX,
      start_y: event.clientY,
      start_left: rect.left,
      start_top: rect.top,
    }
    setPosition(current => current ?? { left: rect.left, top: rect.top })
    setIsDragging(true)
    event.currentTarget.setPointerCapture?.(event.pointerId)
    event.preventDefault()
  }

  function on_titlebar_pointer_move(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = drag_ref.current
    const node = window_ref.current
    if (drag === null || node === null || event.pointerId !== drag.pointer_id) {
      return
    }
    const rect = node.getBoundingClientRect()
    const next = clampDialogPosition(
      { width: rect.width, height: rect.height },
      { width: window.innerWidth, height: window.innerHeight },
      drag.start_left + event.clientX - drag.start_x,
      drag.start_top + event.clientY - drag.start_y,
    )
    setPosition(current => (
      current !== null
      && current.left === next.left
      && current.top === next.top
        ? current
        : next
    ))
    event.preventDefault()
  }

  function end_titlebar_drag(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = drag_ref.current
    if (drag === null || event.pointerId !== drag.pointer_id) {
      return
    }
    drag_ref.current = null
    setIsDragging(false)
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  const window_style: CSSProperties | undefined = position === null
    ? undefined
    : { left: position.left, top: position.top }

  const confirm_tone = entry.kind === 'confirm' ? entry.tone : 'primary'
  const window_classes = [
    'window-dialog-window',
    position !== null ? 'is-positioned' : '',
    is_dragging ? 'is-dragging' : '',
  ].filter(Boolean).join(' ')

  return createPortal(
    <div
      className="window-dialog-backdrop"
      role="presentation"
      onClick={event => event.stopPropagation()}
      onPointerDown={event => event.stopPropagation()}
    >
      <div
        ref={window_ref}
        className={window_classes}
        style={window_style}
        role={entry.kind === 'alert' ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-labelledby={title_id}
        aria-describedby={message_id}
        tabIndex={-1}
      >
        <div
          className="window-dialog-titlebar"
          onPointerDown={on_titlebar_pointer_down}
          onPointerMove={on_titlebar_pointer_move}
          onPointerUp={end_titlebar_drag}
          onPointerCancel={end_titlebar_drag}
          onLostPointerCapture={end_titlebar_drag}
        >
          <button
            type="button"
            className="window-dialog-close"
            aria-label="关闭对话框"
            title="关闭"
            onClick={onCancel}
          >
            <span aria-hidden="true">×</span>
          </button>
          <div className="window-dialog-heading">
            <h2 id={title_id}>{entry.title}</h2>
          </div>
        </div>

        <form
          className="window-dialog-form"
          onSubmit={event => {
            event.preventDefault()
            onConfirm(entry.kind === 'prompt' ? input_value : undefined)
          }}
        >
          <div className="window-dialog-body">
            <p id={message_id} className="window-dialog-message">{entry.message}</p>
            {entry.kind === 'prompt' && (
              <input
                ref={input_ref}
                type="text"
                className="window-dialog-input"
                aria-label={entry.message}
                value={input_value}
                placeholder={entry.placeholder || undefined}
                autoComplete="off"
                spellCheck={false}
                onChange={event => setInputValue(event.currentTarget.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter' && event.nativeEvent.isComposing) {
                    event.preventDefault()
                  }
                }}
              />
            )}
          </div>

          <div className="window-dialog-footer">
            {entry.kind !== 'alert' && (
              <Button
                type="button"
                className="window-dialog-btn is-cancel"
                color-theme="normal"
                showShadow={false}
                onClick={onCancel}
              >
                {entry.cancelLabel}
              </Button>
            )}
            <Button
              ref={confirm_btn_ref}
              type="submit"
              className={`window-dialog-btn is-${confirm_tone}`}
              color-theme={confirm_tone}
              showShadow={false}
            >
              {entry.confirmLabel}
            </Button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  )
}

export default function WindowDialog() {
  const entry = useWindowDialogStore(state => state.queue[0] ?? null)
  const confirmCurrent = useWindowDialogStore(state => state.confirmCurrent)
  const cancelCurrent = useWindowDialogStore(state => state.cancelCurrent)
  const previous_focus_ref = useRef<HTMLElement | null>(null)
  const is_open = entry !== null

  useDisableScroll(is_open)

  useLayoutEffect(() => {
    if (!is_open) {
      return
    }
    previous_focus_ref.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
    return () => {
      const previous = previous_focus_ref.current
      previous_focus_ref.current = null
      if (previous !== null && previous.isConnected) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [is_open])

  if (entry === null) {
    return null
  }

  return (
    <WindowDialogModal
      key={entry.id}
      entry={entry}
      onConfirm={confirmCurrent}
      onCancel={cancelCurrent}
    />
  )
}
