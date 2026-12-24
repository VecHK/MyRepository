import type { Attributes, AttributeValueType } from '../shared/attributes'

export type TagIdMap = ReadonlyMap<number, number>

function is_record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function map_tag_id(value: unknown, map: TagIdMap): unknown {
  return typeof value === 'number' && map.has(value) ? map.get(value) : value
}

/**
 * Saved-query `listing` attributes store TagOption objects in a legacy shape:
 * `{ value: TagID, label, color, ... }` inside value_table / client_filter_rules.
 * Only rewrite those value fields; never blanket-replace every number in JSON.
 */
function rewrite_tag_option_array(input: unknown, map: TagIdMap): unknown {
  if (!Array.isArray(input)) {
    return input
  }
  let changed = false
  const result = input.map(option => {
    if (!is_record(option) || typeof option.value !== 'number') {
      return option
    }
    const next_value = map_tag_id(option.value, map)
    if (next_value === option.value) {
      return option
    }
    changed = true
    return { ...option, value: next_value }
  })
  return changed ? result : input
}

function rewrite_has_tag_value(value: unknown, map: TagIdMap): unknown {
  if (!is_record(value) || !Array.isArray(value.input)) {
    return value
  }
  const next_input = rewrite_tag_option_array(value.input, map)
  return next_input === value.input ? value : { ...value, input: next_input }
}

function rewrite_listing(parsed: unknown, map: TagIdMap): unknown {
  if (!is_record(parsed)) {
    return parsed
  }

  let changed = false
  const next: Record<string, unknown> = { ...parsed }

  if (is_record(parsed.value_table)) {
    const next_table: Record<string, unknown> = {}
    let table_changed = false
    for (const [key, value] of Object.entries(parsed.value_table)) {
      const rewritten = rewrite_has_tag_value(value, map)
      next_table[key] = rewritten
      if (rewritten !== value) {
        table_changed = true
      }
    }
    if (table_changed) {
      next.value_table = next_table
      changed = true
    }
  }

  if (Array.isArray(parsed.client_filter_rules)) {
    let rules_changed = false
    const next_rules = parsed.client_filter_rules.map(rule => {
      if (!is_record(rule) || !is_record(rule.init_value)) {
        return rule
      }
      const init_value = rewrite_has_tag_value(rule.init_value, map)
      if (init_value === rule.init_value) {
        return rule
      }
      rules_changed = true
      return { ...rule, init_value }
    })
    if (rules_changed) {
      next.client_filter_rules = next_rules
      changed = true
    }
  }

  return changed ? next : parsed
}

function parse_json_maybe(value: unknown): { parsed: unknown, is_string: boolean } | null {
  if (typeof value === 'string') {
    try {
      return { parsed: JSON.parse(value) as unknown, is_string: true }
    } catch {
      return null
    }
  }
  return { parsed: value, is_string: false }
}

function collect_tag_options(input: unknown, out: Set<number>): void {
  if (!Array.isArray(input)) return
  for (const option of input) {
    if (is_record(option) && typeof option.value === 'number') out.add(option.value)
  }
}

function collect_has_tag_value(value: unknown, out: Set<number>): void {
  if (is_record(value) && Array.isArray(value.input)) collect_tag_options(value.input, out)
}

function collect_listing_reference_ids(parsed: unknown, out: Set<number>): void {
  if (!is_record(parsed)) return
  if (is_record(parsed.value_table)) {
    for (const value of Object.values(parsed.value_table)) collect_has_tag_value(value, out)
  }
  if (Array.isArray(parsed.client_filter_rules)) {
    for (const rule of parsed.client_filter_rules) {
      if (is_record(rule)) collect_has_tag_value(rule.init_value, out)
    }
  }
}

function collect_steps_reference_ids(parsed: unknown, out: Set<number>): void {
  if (!Array.isArray(parsed)) return
  for (const step of parsed) {
    if (!is_record(step)) continue
    for (const key of ['tag', 'from', 'to'] as const) {
      const snapshot = step[key]
      if (is_record(snapshot) && typeof snapshot.id === 'number') out.add(snapshot.id)
    }
  }
}

/**
 * Collect every numeric TagID referenced from the same structured locations
 * rewritten by `rewrite_tag_ids_in_attributes`. Used while allocating fresh
 * Tag Item ids so that an unresolved old TagID is not accidentally retargeted
 * to a different new Tag with the same numeric id.
 */
export function collect_tag_reference_ids_from_attributes(
  attributes: Attributes,
): Set<number> {
  const out = new Set<number>()
  if ('listing' in attributes) {
    const decoded = parse_json_maybe(attributes.listing)
    if (decoded !== null) collect_listing_reference_ids(decoded.parsed, out)
  }
  if ('queries' in attributes && Array.isArray(attributes.queries)) {
    for (const entry of attributes.queries) {
      if (is_record(entry) && 'listing' in entry) {
        const decoded = parse_json_maybe(entry.listing)
        if (decoded !== null) collect_listing_reference_ids(decoded.parsed, out)
      }
    }
  }
  if ('steps' in attributes) {
    const decoded = parse_json_maybe(attributes.steps)
    if (decoded !== null) collect_steps_reference_ids(decoded.parsed, out)
  }
  return out
}

function rewrite_tag_snapshot(value: unknown, map: TagIdMap): unknown {
  if (!is_record(value)) {
    return value
  }
  let changed = false
  const next: Record<string, unknown> = { ...value }
  if (typeof value.id === 'number' && map.has(value.id)) {
    next.id = map.get(value.id)
    changed = true
  }
  if (typeof value.name === 'string' && typeof value.title !== 'string') {
    next.title = value.name
    delete next.name
    changed = true
  }
  return changed ? next : value
}

function rewrite_steps(parsed: unknown, map: TagIdMap): unknown {
  if (!Array.isArray(parsed)) {
    return parsed
  }
  let changed = false
  const next_steps = parsed.map(step => {
    if (!is_record(step)) {
      return step
    }
    let step_changed = false
    const next: Record<string, unknown> = { ...step }
    for (const key of ['tag', 'from', 'to'] as const) {
      if (!(key in step)) {
        continue
      }
      const rewritten = rewrite_tag_snapshot(step[key], map)
      if (rewritten !== step[key]) {
        next[key] = rewritten
        step_changed = true
      }
    }
    if (step_changed) {
      changed = true
    }
    return step_changed ? next : step
  })
  return changed ? next_steps : parsed
}

/**
 * Rewrite TagIDs embedded in the two attributes structures that can carry
 * Tag references: saved-query `listing` and import-option `steps`. The
 * mapping itself is built by the v1→v2 schema migration and by archive import.
 */
export function rewrite_tag_ids_in_attributes(
  attributes: Attributes,
  map: TagIdMap,
): Attributes {
  let next = attributes

  if ('listing' in attributes) {
    const decoded = parse_json_maybe(attributes.listing)
    if (decoded !== null) {
      const rewritten = rewrite_listing(decoded.parsed, map)
      if (rewritten !== decoded.parsed) {
        next = {
          ...next,
          listing: (decoded.is_string ? JSON.stringify(rewritten) : rewritten) as AttributeValueType,
        }
      }
    }
  }

  if ('queries' in attributes && Array.isArray(attributes.queries)) {
    let queries_changed = false
    const rewritten_queries = attributes.queries.map(entry => {
      if (!is_record(entry) || !('listing' in entry)) {
        return entry
      }
      const decoded = parse_json_maybe(entry.listing)
      if (decoded === null) {
        return entry
      }
      const rewritten = rewrite_listing(decoded.parsed, map)
      if (rewritten === decoded.parsed) {
        return entry
      }
      queries_changed = true
      return {
        ...entry,
        listing: (decoded.is_string ? JSON.stringify(rewritten) : rewritten) as AttributeValueType,
      }
    })
    if (queries_changed) {
      next = {
        ...next,
        queries: rewritten_queries as AttributeValueType,
      }
    }
  }

  if ('steps' in attributes) {
    const decoded = parse_json_maybe(attributes.steps)
    if (decoded !== null) {
      const rewritten = rewrite_steps(decoded.parsed, map)
      if (rewritten !== decoded.parsed) {
        next = {
          ...next,
          steps: (decoded.is_string ? JSON.stringify(rewritten) : rewritten) as AttributeValueType,
        }
      }
    }
  }

  return next
}
