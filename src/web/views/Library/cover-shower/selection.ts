import type { Item } from 'server/core/Item'

import type { LibraryTagInfo } from '../shared/useLibraryTagInfo'

export type CoverShowerKind = 'book' | 'gallery' | 'picture' | 'common'
export type CoverShowerLayout = 'grid' | 'list'

export const BOOK_COVER_TYPE_TAG_NAMES = [
  'type/artistcg',
  'type/doujinshi',
  'type/manga',
] as const

export const COVER_SHOWER_LAYOUTS = {
  common: ['grid', 'list'],
  book: ['grid', 'list'],
  gallery: ['grid', 'list'],
  picture: ['grid', 'list'],
} as const satisfies Record<CoverShowerKind, readonly CoverShowerLayout[]>

function has_tag_name(
  item: Item,
  tag_names: ReadonlyMap<number, string>,
  names: readonly string[],
): boolean {
  return item.tags.some(tag_id => {
    const name = tag_names.get(tag_id)
    return name !== undefined && names.includes(name)
  })
}

export function getCoverShowerCandidate(
  item: Item,
  tag_info: LibraryTagInfo | null,
): CoverShowerKind {
  if (tag_info === null) {
    return 'common'
  }
  if (has_tag_name(item, tag_info.type_names, BOOK_COVER_TYPE_TAG_NAMES)) {
    return 'book'
  }
  if (has_tag_name(item, tag_info.media_names, ['media/gallery'])) {
    return 'gallery'
  }
  if (has_tag_name(item, tag_info.media_names, ['media/picture'])) {
    return 'picture'
  }
  return 'common'
}

export function resolveCoverShower(
  item: Item,
  tag_info: LibraryTagInfo | null,
  layout: CoverShowerLayout,
  supported_layouts: Record<CoverShowerKind, readonly CoverShowerLayout[]> = COVER_SHOWER_LAYOUTS,
): CoverShowerKind {
  const candidate = getCoverShowerCandidate(item, tag_info)
  return supported_layouts[candidate].includes(layout) ? candidate : 'common'
}
