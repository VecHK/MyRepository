import { parseRawItem, type Item_raw } from '../../shared/item'

type Primitive = string | number | boolean | bigint | symbol | null | undefined

/** The JSON-safe shape of an action result: Date fields become ISO strings. */
export type Serialized<T> =
  T extends Date ? string
  : T extends Primitive ? T
  : T extends readonly (infer U)[] ? Serialized<U>[]
  : T extends object ? { [K in keyof T]: Serialized<T[K]> }
  : T

function is_record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function is_raw_item(value: unknown): value is Item_raw {
  if (!is_record(value)) {
    return false
  }
  return (
    typeof value.id === 'number'
    && typeof value.role === 'string'
    && typeof value.title === 'string'
    && typeof value.create_date === 'string'
    && typeof value.update_date === 'string'
    && (value.release_date === null || typeof value.release_date === 'string')
    && (value.role === 'tag' ? !('tags' in value) : Array.isArray(value.tags))
    && is_record(value.attributes)
    && Array.isArray(value.children)
    && 'parent_id' in value
    && 'order_index' in value
    && 'blob_id' in value
    && 'cover' in value
    && 'blob' in value
  )
}

function decode_action_response_value(value: unknown): unknown {
  if (Array.isArray(value)) {
    let changed = false
    const next = value.map(child => {
      const decoded = decode_action_response_value(child)
      if (decoded !== child) {
        changed = true
      }
      return decoded
    })
    return changed ? next : value
  }
  if (is_raw_item(value)) {
    return parseRawItem(value)
  }
  if (!is_record(value)) {
    return value
  }

  let next: Record<string, unknown> | null = null
  for (const [key, child] of Object.entries(value)) {
    if (key === 'attributes') {
      // attributes are arbitrary user data; an attribute called create_date
      // must not be mistaken for an Item date.
      continue
    }
    const decoded = decode_action_response_value(child)
    if (decoded === child) {
      continue
    }
    if (next === null) {
      next = { ...value }
    }
    next[key] = decoded
  }
  return next ?? value
}

/**
 * RequestAction responses arrive as JSON. HTTP JSON has no Date values, so
 * Item dates arrive as strings even though server action types describe the
 * in-process Item. Rehydrate them once at the request boundary so callers
 * always receive the domain type the action's return type promises.
 */
export function parseActionResponse<T>(value: Serialized<T>): T {
  return decode_action_response_value(value) as T
}
