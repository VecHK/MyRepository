import { item_tag_ids } from '../../../../shared/item'
import type { Item, ItemID } from '../../../../shared/item'

import type { LibraryTagInfo } from '../shared/useLibraryTagInfo'

export type CoverShowerKind = 'book' | 'book3d' | 'gallery' | 'picture' | 'common'
export type CoverShowerLayout = 'grid' | 'list' | 'coverflow'

export const BOOK_COVER_TYPE_TAG_NAMES = [
  'type/artistcg',
  'type/doujinshi',
  'type/manga',
] as const

export const COVER_SHOWER_LAYOUTS = {
  common: ['grid', 'list', 'coverflow'],
  book: ['grid', 'list', 'coverflow'],
  book3d: ['coverflow'],
  gallery: ['grid', 'list', 'coverflow'],
  picture: ['grid', 'list', 'coverflow'],
} as const satisfies Record<CoverShowerKind, readonly CoverShowerLayout[]>

export const COVERFLOW_GALLERY_PREVIEW_COUNT = 9

function has_tag_name(
  item: Item,
  tag_names: ReadonlyMap<number, string>,
  names: readonly string[],
): boolean {
  return item_tag_ids(item).some(tag_id => {
    const name = tag_names.get(tag_id)
    return name !== undefined && names.includes(name)
  })
}

export function getCoverShowerCandidate(
  item: Item,
  tag_info: LibraryTagInfo,
): CoverShowerKind {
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

function getCoverFlowKind(
  item: Item,
  tag_info: LibraryTagInfo,
): CoverShowerKind {
  if (has_tag_name(item, tag_info.type_names, ['type/manga'])) {
    return 'book3d'
  }
  if (has_tag_name(item, tag_info.type_names, ['type/doujinshi'])) {
    return 'book'
  }
  if (has_tag_name(item, tag_info.type_names, ['type/artistcg'])) {
    return 'gallery'
  }
  return getCoverShowerCandidate(item, tag_info)
}

export function resolveCoverShower(
  item: Item,
  tag_info: LibraryTagInfo,
  layout: CoverShowerLayout,
  supported_layouts: Record<CoverShowerKind, readonly CoverShowerLayout[]> = COVER_SHOWER_LAYOUTS,
): CoverShowerKind {
  if (item.role === 'doc' || item.role === 'dir') return 'common'
  const candidate = layout === 'coverflow'
    ? getCoverFlowKind(item, tag_info)
    : getCoverShowerCandidate(item, tag_info)
  return supported_layouts[candidate].includes(layout) ? candidate : 'common'
}

export function getCoverflowGalleryChildIds(item: Item): ItemID[] {
  return item.children.slice(0, COVERFLOW_GALLERY_PREVIEW_COUNT)
}
