import { useState, type CSSProperties, type RefObject } from 'react'

import type { Tag, TagID } from 'server/core/Tag'
import {
  getTagColor,
  QUICK_TAG_COLOR_HEX,
} from '../../../shared/quick-tags'

export default function QuickTagMenu({
  quick_tags,
  item_tags,
  on_toggle_tag,
  tag_picker_open,
  tag_picker_anchor_ref,
  on_toggle_tag_picker,
}: {
  quick_tags: Tag[]
  item_tags: TagID[]
  on_toggle_tag: (tag: Tag) => void | Promise<void>
  tag_picker_open: boolean
  tag_picker_anchor_ref: RefObject<HTMLButtonElement>
  on_toggle_tag_picker: () => void
}) {
  const [hovered_tag_id, setHoveredTagId] = useState<TagID | null>(null)
  const [pending_tag_id, setPendingTagId] = useState<TagID | null>(null)
  const hovered_tag = hovered_tag_id === null
    ? undefined
    : quick_tags.find(tag => tag.id === hovered_tag_id)

  async function toggle_tag(tag: Tag) {
    if (pending_tag_id !== null) {
      return
    }
    setPendingTagId(tag.id)
    try {
      await on_toggle_tag(tag)
    } finally {
      setPendingTagId(null)
    }
  }

  return (
    <div className="library-quick-tags">
      {
        quick_tags.length > 0 && (
          <div className="library-quick-tag-dots" role="group" aria-label="快捷 tag">
            {
              quick_tags.map(tag => {
                const color = getTagColor(tag.attributes)
                const applied = item_tags.includes(tag.id)
                const pending = pending_tag_id === tag.id
                return (
                  <button
                    key={tag.id}
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={applied}
                    aria-label={tag.name}
                    aria-disabled={pending_tag_id !== null}
                    className={[
                      'library-quick-tag-dot',
                      color === null ? 'is-colorless' : '',
                      applied ? 'is-applied' : '',
                      pending ? 'is-pending' : '',
                    ].filter(Boolean).join(' ')}
                    style={color === null ? undefined : {
                      '--quick-tag-color': QUICK_TAG_COLOR_HEX[color],
                    } as CSSProperties}
                    onPointerEnter={() => setHoveredTagId(tag.id)}
                    onPointerLeave={() => {
                      setHoveredTagId(current => current === tag.id ? null : current)
                    }}
                    onFocus={() => setHoveredTagId(tag.id)}
                    onBlur={() => {
                      setHoveredTagId(current => current === tag.id ? null : current)
                    }}
                    onClick={() => {
                      void toggle_tag(tag)
                    }}
                  ></button>
                )
              })
            }
          </div>
        )
      }
      <button
        type="button"
        ref={tag_picker_anchor_ref}
        className="library-quick-tag-label"
        aria-live="polite"
        aria-haspopup="dialog"
        aria-expanded={tag_picker_open}
        onClick={on_toggle_tag_picker}
      >
        <svg
          className="library-quick-tag-label-icon"
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M20.6 13.4 12 22l-9-9V3h10l7.6 7.6a2 2 0 0 1 0 2.8Z" />
          <circle cx="7.5" cy="8.5" r="1.25" />
        </svg>
        <span>{hovered_tag?.name ?? 'Tags...'}</span>
      </button>
    </div>
  )
}
