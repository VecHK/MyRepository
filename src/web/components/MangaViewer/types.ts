import type { ItemID } from '../../../shared/item'

export type ReaderMode = 'scroll' | 'page'

export type ViewerImage = {
  id: ItemID
  failure: string | null
  src: string
  width: number
  height: number
}
