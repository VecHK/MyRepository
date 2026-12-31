import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'

import type { Item } from '../../../../shared/item'
import LayoutDialog, {
  type LayoutDialogShowRule,
} from '../../../components/LayoutDialog'

import type { MenuPoint } from '../types'
import { useConfirmActionArm } from './confirm-action-arm'
import { computePopoverPosition, type PopoverSide } from '../../../utils/menu-position'
import './ItemRenamePopover.scss'

export type TextInputPopoverAnchor =
  | { kind: 'point'; point: MenuPoint }
  | { kind: 'element'; ref: RefObject<HTMLElement | null> }

export function TextInputPopover({
  anchor,
  preferred_side,
  gap = 8,
  initial_value = '',
  unchanged_value,
  placeholder,
  dialog_label,
  input_label,
  confirm_label,
  cancel_label,
  arm_confirm = false,
  arm_key = '',
  show_rule,
  on_submit,
  on_cancel,
}: {
  anchor: TextInputPopoverAnchor
  preferred_side?: PopoverSide
  gap?: number
  initial_value?: string
  unchanged_value?: string
  placeholder?: string
  dialog_label: string
  input_label: string
  confirm_label: string
  cancel_label: string
  arm_confirm?: boolean
  arm_key?: string
  show_rule?: LayoutDialogShowRule
  on_submit: (value: string) => void
  on_cancel: () => void
}) {
  const popover_ref = useRef<HTMLDivElement>(null)
  const input_ref = useRef<HTMLInputElement>(null)
  const previous_focus_ref = useRef<HTMLElement | null>(null)
  const [value, setValue] = useState(initial_value)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)
  const point_x = anchor.kind === 'point' ? anchor.point.x : null
  const point_y = anchor.kind === 'point' ? anchor.point.y : null
  const anchor_element_ref = anchor.kind === 'element' ? anchor.ref : null
  const show_at_point = (
    show_rule !== undefined
    && point_x !== null
    && point_y !== null
  )
  const { is_armed: hook_armed, restart: restart_confirm_arm } = useConfirmActionArm(
    arm_confirm && (show_at_point || position !== null),
    arm_key,
  )
  const is_armed = arm_confirm ? hook_armed : true
  const resolved_side: PopoverSide = preferred_side ?? (
    anchor.kind === 'point' ? 'top' : 'bottom'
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
    if (show_at_point) {
      return
    }
    const popover = popover_ref.current
    if (popover === null) {
      return
    }
    const anchor_element = anchor_element_ref?.current ?? null
    if (anchor_element_ref !== null && anchor_element === null) {
      return
    }

    function update_position() {
      if (popover === null) {
        return
      }
      let trigger: {
        top: number
        left: number
        right: number
        bottom: number
        width: number
        height: number
      }
      if (point_x !== null && point_y !== null) {
        trigger = {
          top: point_y,
          left: point_x,
          right: point_x,
          bottom: point_y,
          width: 0,
          height: 0,
        }
      } else {
        const current_el = anchor_element_ref?.current ?? null
        if (current_el === null) {
          return
        }
        trigger = current_el.getBoundingClientRect()
      }

      const next = computePopoverPosition({
        trigger,
        panel: popover.getBoundingClientRect(),
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
        },
        preferred_side: resolved_side,
        gap,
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
    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(update_position)
      observer.observe(popover)
      if (anchor_element !== null) {
        observer.observe(anchor_element)
      }
    }
    return () => {
      window.removeEventListener('resize', update_position)
      window.removeEventListener('scroll', update_position, true)
      observer?.disconnect()
    }
  }, [anchor_element_ref, gap, point_x, point_y, resolved_side, show_at_point])

  useEffect(() => {
    function on_pointer_down(event: PointerEvent) {
      const target = event.target
      if (!(target instanceof Node)) {
        return
      }
      if (
        popover_ref.current?.contains(target)
        || anchor_element_ref?.current?.contains(target)
      ) {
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
  }, [anchor_element_ref, on_cancel])

  const trimmed = value.trim()
  const style: CSSProperties | undefined = show_at_point
    ? undefined
    : position === null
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
    if (unchanged_value !== undefined && trimmed === unchanged_value) {
      on_cancel()
      return
    }
    on_submit(trimmed)
  }

  return createPortal(
    <LayoutDialog
      ref={popover_ref}
      mode="fixed"
      showRule={show_at_point ? show_rule : undefined}
      anchorPoint={show_at_point && point_x !== null && point_y !== null
        ? { x: point_x, y: point_y }
        : undefined}
      className="item-rename-popover"
      role="dialog"
      aria-modal="true"
      aria-label={dialog_label}
      style={style}
      onClick={event => event.stopPropagation()}
      onPointerDown={event => event.stopPropagation()}
      actions={{
        scene: 'actions',
        position: 'right',
        actions: [
          {
            type: 'custom',
            node: (
              <button
                type="button"
                className="item-rename-confirm"
                aria-label={confirm_label}
                aria-disabled={!is_armed}
                title="确认"
                disabled={trimmed === ''}
                onClick={() => submit()}
              >✓</button>
            ),
          },
          {
            type: 'custom',
            node: (
              <button
                type="button"
                className="item-rename-cancel"
                aria-label={cancel_label}
                title="取消"
                onClick={on_cancel}
              >✕</button>
            ),
          },
        ],
      }}
    >
      <form
        className="item-rename-form"
        onSubmit={event => {
          event.preventDefault()
          submit()
        }}
      >
        <input
          ref={input_ref}
          className="item-rename-input"
          type="text"
          value={value}
          placeholder={placeholder}
          aria-label={input_label}
          autoComplete="off"
          spellCheck={false}
          onChange={event => setValue(event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && event.nativeEvent.isComposing) {
              event.preventDefault()
            }
          }}
        />
      </form>
    </LayoutDialog>,
    document.body,
  )
}

export default function ItemRenamePopover({
  item,
  point,
  on_submit,
  on_cancel,
}: {
  item: Pick<Item, 'id' | 'title'>
  point: MenuPoint
  on_submit: (title: string) => void
  on_cancel: () => void
}) {
  return (
    <TextInputPopover
      anchor={{ kind: 'point', point }}
      preferred_side="top"
      initial_value={item.title}
      unchanged_value={item.title}
      dialog_label="重新命名"
      input_label="新标题"
      confirm_label="确认重新命名"
      cancel_label="取消重新命名"
      arm_confirm
      arm_key={`${item.id}:${point.x}:${point.y}`}
      show_rule={{ scene: 'center-bottom' }}
      on_submit={on_submit}
      on_cancel={on_cancel}
    />
  )
}
