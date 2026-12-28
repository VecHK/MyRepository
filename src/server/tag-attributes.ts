import { z } from 'zod'

import type { Attributes } from '../shared/attributes'
import {
  QUICK_TAG_COLORS,
  type TagAttributesPatch,
  type TagUserAttributes,
} from '../shared/quick-tags'

const quick_tag_order_schema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const tag_color_schema = z.enum(QUICK_TAG_COLORS)

/** Validates the complete user attributes payload when creating a Tag. */
export const tag_user_attributes_schema = z.strictObject({
  quick_tag_order: quick_tag_order_schema.optional(),
  tag_color: tag_color_schema.optional(),
})

/** Validates a per-key Tag attribute patch; null removes the key. */
export const tag_attributes_patch_schema = z.strictObject({
  quick_tag_order: quick_tag_order_schema.nullable().optional(),
  tag_color: tag_color_schema.nullable().optional(),
})

export function parse_tag_user_attributes(value: unknown): TagUserAttributes {
  return tag_user_attributes_schema.parse(value) as TagUserAttributes
}

export function parse_tag_attributes_patch(value: unknown): TagAttributesPatch {
  return tag_attributes_patch_schema.parse(value) as TagAttributesPatch
}

/**
 * Apply a validated patch to the current Tag attributes without touching the
 * server-managed reference_count. Unknown keys in legacy rows are preserved;
 * the API only ever writes the whitelisted user keys.
 */
export function apply_tag_attributes_patch(
  current: Attributes,
  patch: TagAttributesPatch,
): Attributes {
  const next: Attributes = { ...current }
  delete next.reference_count

  if (Object.hasOwn(patch, 'quick_tag_order')) {
    if (patch.quick_tag_order === null) delete next.quick_tag_order
    else if (patch.quick_tag_order !== undefined) next.quick_tag_order = patch.quick_tag_order
  }
  if (Object.hasOwn(patch, 'tag_color')) {
    if (patch.tag_color === null) delete next.tag_color
    else if (patch.tag_color !== undefined) next.tag_color = patch.tag_color
  }

  return next
}
