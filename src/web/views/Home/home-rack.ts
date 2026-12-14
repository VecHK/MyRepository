import type { Item } from 'server/core/Item'
import { getPageDirection } from 'web/utils/page-direction'
import {
  getBookFrontThumb,
  getBookTexture,
  isBookTextureV2,
} from '../Bookshelf/book-texture'

export type HomeRackRows = {
  top: Item[]
  bottom: Item[]
}

const RACK_COVER_HEIGHT = 320
const RACK_GAP = 18
const PLACEHOLDER_ASPECT = 157 / 220

export function getHomeRackBookWidth(item: Item): number {
  const texture = getBookTexture(item)
  if (isBookTextureV2(texture)) {
    const direction = getPageDirection(item) ?? 'rtl'
    const front = getBookFrontThumb(texture, direction)
    if (front.height > 0) {
      return front.width / front.height * RACK_COVER_HEIGHT
    }
  }
  if (
    item.cover !== null &&
    Number.isFinite(item.cover_width) &&
    Number.isFinite(item.cover_height) &&
    item.cover_width > 0 &&
    item.cover_height > 0
  ) {
    return item.cover_width / item.cover_height * RACK_COVER_HEIGHT
  }
  return PLACEHOLDER_ASPECT * RACK_COVER_HEIGHT
}

export function layoutHomeRackRows(items: Item[]): HomeRackRows {
  const top: Item[] = []
  const bottom: Item[] = []
  let top_width = 0
  let bottom_width = 0

  for (const item of items) {
    const width = getHomeRackBookWidth(item)
    if (top_width <= bottom_width) {
      if (top.length > 0) {
        top_width += RACK_GAP
      }
      top.push(item)
      top_width += width
    } else {
      if (bottom.length > 0) {
        bottom_width += RACK_GAP
      }
      bottom.push(item)
      bottom_width += width
    }
  }

  return { top, bottom }
}
