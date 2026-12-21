import type { Item } from '../../../shared/item'
import { getPageDirection } from 'web/utils/page-direction'
import {
  getBookFrontThumb,
  getBookTexture,
  isBookTextureV2,
} from '../Bookshelf/book-texture'

export type HomeRackBookPlacement = {
  item: Item
  margin_left: number
  z_index: number
  is_front_overlap: boolean
  rotate_y: number
  rotate_z: number
  skew_y: number
  scale: number
}

export type HomeRackRows = {
  top: HomeRackBookPlacement[]
  bottom: HomeRackBookPlacement[]
}

const RACK_COVER_HEIGHT = 320
const MIN_BOOK_WIDTH = 90
const PLACEHOLDER_ASPECT = 157 / 220

const OVERLAP_PROBABILITY = 0.3
const ZERO_PROBABILITY = 0.35
const SMALL_GAP_MIN = 4
const SMALL_GAP_MAX = 8
const OVERLAP_MIN = 0.08
const OVERLAP_MAX = 0.22
const FNV_OFFSET_BASIS = 2166136261
const FNV_PRIME = 16777619
const UINT32_RANGE = 0x100000000
const HALF_PROBABILITY = 0.5
const ANGLE_ROUNDING_FACTOR = 100
const SCALE_ROUNDING_FACTOR = 1000

function hashString(value: string): number {
  let hash = FNV_OFFSET_BASIS
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, FNV_PRIME)
  }
  return hash >>> 0
}

function randomUnit(value: string): number {
  return hashString(value) / UINT32_RANGE
}

function randomInRange(value: string, min: number, max: number): number {
  return min + randomUnit(value) * (max - min)
}

function randomSign(value: string): number {
  return randomUnit(value) < HALF_PROBABILITY ? -1 : 1
}

export function getHomeRackBookWidth(item: Item): number {
  const texture = getBookTexture(item)
  if (isBookTextureV2(texture)) {
    const direction = getPageDirection(item) ?? 'rtl'
    const front = getBookFrontThumb(texture, direction)
    if (front.height > 0) {
      return Math.max(
        MIN_BOOK_WIDTH,
        front.width / front.height * RACK_COVER_HEIGHT,
      )
    }
  }
  if (
    item.cover !== null &&
    Number.isFinite(item.cover.width) &&
    Number.isFinite(item.cover.height) &&
    item.cover.width > 0 &&
    item.cover.height > 0
  ) {
    return Math.max(
      MIN_BOOK_WIDTH,
      item.cover.width / item.cover.height * RACK_COVER_HEIGHT,
    )
  }
  return Math.max(MIN_BOOK_WIDTH, PLACEHOLDER_ASPECT * RACK_COVER_HEIGHT)
}

function getGapForWidths(
  previous: Item,
  item: Item,
  previous_width: number,
  width: number,
): number {
  const key = `${previous.id}:${item.id}:gap`
  const roll = randomUnit(key)

  if (roll < OVERLAP_PROBABILITY) {
    const overlap = randomInRange(
      `${key}:overlap`,
      OVERLAP_MIN,
      OVERLAP_MAX,
    )
    return -Math.round(Math.min(previous_width, width) * overlap)
  }

  if (roll < OVERLAP_PROBABILITY + ZERO_PROBABILITY) {
    return 0
  }

  return Math.round(randomInRange(
    `${key}:small`,
    SMALL_GAP_MIN,
    SMALL_GAP_MAX,
  ))
}

export function getHomeRackBookGap(
  previous: Item,
  item: Item,
): number {
  return getGapForWidths(
    previous,
    item,
    getHomeRackBookWidth(previous),
    getHomeRackBookWidth(item),
  )
}

type PendingPlacement = {
  item: Item
  margin_left: number
  layer: number
  is_front_overlap: boolean
}

type RowState = {
  placements: PendingPlacement[]
  width: number
  last_item: Item | null
  last_width: number
  layer: number
}

function createRowState(): RowState {
  return {
    placements: [],
    width: 0,
    last_item: null,
    last_width: 0,
    layer: 0,
  }
}

function getCandidateWidth(
  row: RowState,
  item: Item,
  item_width: number,
) {
  if (row.last_item === null) {
    return { gap: 0, width: item_width }
  }
  const gap = getGapForWidths(
    row.last_item,
    item,
    row.last_width,
    item_width,
  )
  return {
    gap,
    width: row.width + gap + item_width,
  }
}

function placeItem(
  row: RowState,
  item: Item,
  item_width: number,
  candidate: { gap: number; width: number },
) {
  const previous = row.placements[row.placements.length - 1]
  let layer = row.layer

  if (previous !== undefined && candidate.gap < 0) {
    const key = `${previous.item.id}:${item.id}:front`
    const current_is_front = randomUnit(key) < 0.5
    if (current_is_front) {
      layer += 1
    } else {
      layer -= 1
      previous.is_front_overlap = true
    }
  } else {
    layer = 0
  }

  row.placements.push({
    item,
    margin_left: candidate.gap,
    layer,
    is_front_overlap: previous !== undefined &&
      candidate.gap < 0 &&
      layer > previous.layer,
  })
  row.width = candidate.width
  row.last_item = item
  row.last_width = item_width
  row.layer = layer
}

function finalizeRow(row: RowState): HomeRackBookPlacement[] {
  const min_layer = Math.min(...row.placements.map(item => item.layer), 0)

  return row.placements.map((placement) => {
    const id = String(placement.item.id)
    const front = placement.is_front_overlap

    const rotate_y = randomSign(`${id}:rotate-y-sign`) * randomInRange(
      `${id}:rotate-y`,
      front ? 3 : 0.5,
      front ? 7 : 1.5,
    )
    const rotate_z = randomSign(`${id}:rotate-z-sign`) * randomInRange(
      `${id}:rotate-z`,
      front ? 0.8 : 0.2,
      front ? 1.8 : 0.5,
    )
    const skew_y = randomSign(`${id}:skew-y-sign`) * randomInRange(
      `${id}:skew-y`,
      front ? 0.4 : 0.1,
      front ? 1.2 : 0.3,
    )
    const scale = front
      ? randomInRange(`${id}:scale`, 1.01, 1.025)
      : 1

    return {
      item: placement.item,
      margin_left: placement.margin_left,
      z_index: placement.layer - min_layer + 1,
      is_front_overlap: front,
      rotate_y: Math.round(rotate_y * ANGLE_ROUNDING_FACTOR) / ANGLE_ROUNDING_FACTOR,
      rotate_z: Math.round(rotate_z * ANGLE_ROUNDING_FACTOR) / ANGLE_ROUNDING_FACTOR,
      skew_y: Math.round(skew_y * ANGLE_ROUNDING_FACTOR) / ANGLE_ROUNDING_FACTOR,
      scale: Math.round(scale * SCALE_ROUNDING_FACTOR) / SCALE_ROUNDING_FACTOR,
    }
  })
}

export function layoutHomeRackRows(items: Item[]): HomeRackRows {
  const top = createRowState()
  const bottom = createRowState()

  for (const item of items) {
    const width = getHomeRackBookWidth(item)
    const top_candidate = getCandidateWidth(top, item, width)
    const bottom_candidate = getCandidateWidth(bottom, item, width)

    if (top_candidate.width <= bottom_candidate.width) {
      placeItem(top, item, width, top_candidate)
    } else {
      placeItem(bottom, item, width, bottom_candidate)
    }
  }

  return {
    top: finalizeRow(top),
    bottom: finalizeRow(bottom),
  }
}
