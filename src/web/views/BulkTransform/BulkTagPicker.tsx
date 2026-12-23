import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'

import type { Tag, TagSnapshot } from '../../../shared/tag'
import { requestAction } from 'web/api/action'
import { appAlert } from 'web/components/AppDialog'
import TagSearchPicker from 'web/components/TagSearchPicker'

import { computePopoverPosition } from '../Library/shared/menu-position'

export default function BulkTagPicker({
  tag,
  on_pick,
  label,
  disabled = false,
}: {
  tag: TagSnapshot | null
  on_pick: (tag: Tag) => void
  label: string
  disabled?: boolean
}) {
  const trigger_ref = useRef<HTMLButtonElement>(null)
  const panel_ref = useRef<HTMLDivElement>(null)
  const panel_id = useId()
  const [open, set_open] = useState(false)
  const [position, set_position] = useState<{
    top: number
    left: number
  } | null>(null)
  const [creating, setCreating] = useState(false)

  useEffect(() => {
    if (disabled) {
      set_open(false)
      set_position(null)
    }
  }, [disabled])

  useLayoutEffect(() => {
    if (!open) {
      return
    }
    const trigger = trigger_ref.current
    const panel = panel_ref.current
    if (trigger === null || panel === null) {
      return
    }

    function update_position() {
      if (trigger_ref.current === null || panel_ref.current === null) {
        return
      }
      const next = computePopoverPosition({
        trigger: trigger_ref.current.getBoundingClientRect(),
        panel: panel_ref.current.getBoundingClientRect(),
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
        },
        preferred_side: 'bottom',
        gap: 6,
      })
      set_position(current => (
        current !== null
        && current.top === next.top
        && current.left === next.left
          ? current
          : { top: next.top, left: next.left }
      ))
    }

    update_position()
    window.addEventListener('resize', update_position)
    window.addEventListener('scroll', update_position, true)
    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(update_position)
      observer.observe(trigger)
      observer.observe(panel)
    }
    return () => {
      window.removeEventListener('resize', update_position)
      window.removeEventListener('scroll', update_position, true)
      observer?.disconnect()
    }
  }, [open])

  useEffect(() => {
    if (!open) {
      return
    }
    function close() {
      set_open(false)
      set_position(null)
    }
    function on_pointer_down(event: PointerEvent) {
      const target = event.target
      if (!(target instanceof Node)) {
        return
      }
      if (
        trigger_ref.current?.contains(target)
        || panel_ref.current?.contains(target)
      ) {
        return
      }
      close()
    }
    function on_key_down(event: KeyboardEvent) {
      if (event.key !== 'Escape') {
        return
      }
      close()
      trigger_ref.current?.focus()
    }
    document.addEventListener('pointerdown', on_pointer_down, true)
    document.addEventListener('keydown', on_key_down)
    return () => {
      document.removeEventListener('pointerdown', on_pointer_down, true)
      document.removeEventListener('keydown', on_key_down)
    }
  }, [open])

  function close() {
    set_open(false)
    set_position(null)
  }

  if (disabled) {
    return (
      <span
        className="bulk-tag-picker is-disabled"
        aria-label={label}
        title={tag?.title}
      >
        {tag === null ? '未选择标签' : tag.title}
      </span>
    )
  }

  return (
    <>
      <button
        ref={trigger_ref}
        type="button"
        className={`bulk-tag-picker${open ? ' is-open' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panel_id : undefined}
        aria-label={label}
        title={tag?.title}
        onClick={() => {
          set_position(null)
          set_open(value => !value)
        }}
      >
        {tag === null ? '选择标签' : tag.title}
      </button>
      {open && createPortal(
        <div
          ref={panel_ref}
          id={panel_id}
          className="bulk-tag-picker-modal"
          role="dialog"
          aria-label={label}
          style={position === null
            ? { visibility: 'hidden' }
            : { top: position.top, left: position.left }}
        >
          <TagSearchPicker
            selected_tag_ids={tag === null ? [] : [tag.id]}
            on_pick={picked_tag => {
              on_pick(picked_tag)
              close()
            }}
            on_create={tag_name => {
              if (creating) {
                return
              }
              setCreating(true)
              void requestAction('getTagIfNoexistsWillCreateIt', tag_name)
                .then(created_tag => {
                  on_pick(created_tag)
                  close()
                })
                .catch(error => {
                  console.error('创建标签失败', error)
                  void appAlert('创建标签失败')
                })
                .finally(() => {
                  setCreating(false)
                })
            }}
            on_escape={close}
            auto_focus={position !== null}
            aria_label={label}
          />
        </div>,
        document.body,
      )}
    </>
  )
}
