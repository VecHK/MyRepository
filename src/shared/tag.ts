import type { Attributes } from './attributes'
import type { TagItemView, TagID } from './item'

export type { TagID, TagItemView }
export { tagID } from './item'

/** A Tag is an Item with role='tag'. */
export type Tag = TagItemView

/**
 * The small tag representation persisted inside non-Tag attributes (for
 * example import-option `steps`). A Tag ItemView structurally satisfies it.
 */
export type TagSnapshot = {
  id: TagID
  title: string
  attributes: Attributes
}


/** Extract the small value persisted in attributes such as import-option steps. */
export function to_tag_snapshot(tag: Tag): TagSnapshot {
  const { reference_count: _reference_count, ...attributes } = tag.attributes
  return { id: tag.id, title: tag.title, attributes }
}
