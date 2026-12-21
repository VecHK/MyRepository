import type { Tag } from '../../shared/tag'
import {
  getTagColor,
  QUICK_TAG_COLORS,
  type QuickTagColor,
} from '../../shared/quick-tags'

export type TagStickerTone = QuickTagColor | 'none'

const TAG_STICKER_TILTS = [-2.4, 1.2, 2, -1.1, 0.6, -1.8, 2.4] as const

export function getTagStickerTone(
  tag: Pick<Tag, 'attributes'>,
): TagStickerTone {
  return getTagColor(tag.attributes) ?? 'none'
}

export function getTagStickerTilt(tag_id: number): number {
  return TAG_STICKER_TILTS[tag_id % TAG_STICKER_TILTS.length]
}

export function TagStickerIcon({
  className,
}: {
  className?: string
}) {
  return (
    <svg
      className={className}
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.83 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.83Z" />
      <circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="none" />
    </svg>
  )
}
