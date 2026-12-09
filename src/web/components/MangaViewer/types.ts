import type { ItemID } from 'server/core/Item'

export type ViewerImage = {
  id: ItemID
  failure: string | null
  src: string
  width: number
  height: number
}
