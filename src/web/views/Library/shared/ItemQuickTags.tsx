import type { CSSProperties } from 'react'

import type { Tag, TagID } from '../../../../shared/tag'
import { getTagColor, QUICK_TAG_COLOR_HEX } from '../../../../shared/quick-tags'

export default function ItemQuickTags({
  quick_tags,
  item_tags,
}: {
  quick_tags: Tag[]
  item_tags: TagID[]
}) {
  const applied_tags = quick_tags.filter(tag => item_tags.includes(tag.id))
  if (applied_tags.length === 0) {
    return null
  }

  return (
    <span className="library-item-quick-tags" role="group" aria-label="快捷 tag">
      {applied_tags.map(tag => {
        const color = getTagColor(tag.attributes)
        return (
          <span
            key={tag.id}
            role="img"
            aria-label={tag.title}
            title={tag.title}
            className={`library-item-quick-tag ${color === null ? 'is-colorless' : ''}`}
            style={color === null ? undefined : {
              '--quick-tag-color': QUICK_TAG_COLOR_HEX[color],
            } as CSSProperties}
          />
        )
      })}
    </span>
  )
}
