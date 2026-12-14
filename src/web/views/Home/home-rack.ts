import type { Item } from 'server/core/Item'

export type HomeRackRows = {
  top: Item[]
  bottom: Item[]
}

export function splitHomeRackRows(items: Item[]): HomeRackRows {
  const split_index = Math.ceil(items.length / 2)
  return {
    top: items.slice(0, split_index),
    bottom: items.slice(split_index),
  }
}
