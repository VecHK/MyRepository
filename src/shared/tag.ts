import type { Attributes } from './attributes'
import type { TagID } from './item'

export type { TagID }
export { tagID } from './item'

export type Tag = {
  id: TagID
  name: string
  attributes: Attributes
}
