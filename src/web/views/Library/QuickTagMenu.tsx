import { useState, type CSSProperties } from 'react'

import type { Tag, TagID } from '../../../shared/tag'
import {
  getTagColor,
  QUICK_TAG_COLOR_HEX,
} from '../../../shared/quick-tags'

export default function QuickTagMenu({
  quick_tags,
  item_tags,
  on_toggle_tag,
}: {
  quick_tags: Tag[]
  item_tags: TagID[]
  on_toggle_tag: (tag: Tag) => void | Promise<void>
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

  if (quick_tags.length === 0) {
    return null
  }

  return (
    <div className="library-quick-tags">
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
                data-menu-choice=""
                aria-checked={applied}
                aria-label={tag.title}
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
      <div className="library-quick-tag-hint" aria-live="polite">
        <span>{hovered_tag?.title ?? '点击圆形快速设定标签'}</span>
      </div>
    </div>
  )
}
