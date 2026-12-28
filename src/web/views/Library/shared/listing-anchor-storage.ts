import type { ItemID } from '../../../../shared/item'

export type ListingAnchor = {
  item_id: ItemID
  /** Item top relative to the visual viewport top. CoverFlow ignores this. */
  offset: number
  /** Zero-based visual column in a Grid row; lets an anchor-centered window
   * keep the original row grouping instead of re-chunking from its own start. */
  column_index?: number
}

type ListingAnchorStore = {
  version: 2
  entries: Record<string, ListingAnchor>
}

// v1 did not carry the Grid column and could restore a mid-row window with
// different row membership. Ignore those records and let the default page
// load establish a fresh, correctly aligned anchor on the next scroll.
const LISTING_ANCHOR_KEY = 'library-listing-anchors-v2'
const MAX_STORED_ANCHORS = 20
const pane_generations = new Map<string, number>()

function is_record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parse_anchor(value: unknown): ListingAnchor | null {
  if (!is_record(value)) {
    return null
  }
  if (typeof value.item_id !== 'number' || typeof value.offset !== 'number') {
    return null
  }
  if (!Number.isFinite(value.offset)) {
    return null
  }
  if (
    value.column_index !== undefined
    && (
      typeof value.column_index !== 'number'
      || !Number.isInteger(value.column_index)
      || value.column_index < 0
    )
  ) {
    return null
  }
  return {
    item_id: value.item_id as ItemID,
    offset: value.offset,
    ...(value.column_index === undefined
      ? {}
      : { column_index: value.column_index }),
  }
}

function read_store(): Record<string, ListingAnchor> {
  try {
    const raw = window.sessionStorage.getItem(LISTING_ANCHOR_KEY)
    if (raw === null) {
      return {}
    }
    const parsed: unknown = JSON.parse(raw)
    if (
      !is_record(parsed)
      || parsed.version !== 2
      || !is_record(parsed.entries)
    ) {
      return {}
    }
    const entries: Record<string, ListingAnchor> = {}
    for (const [signature, value] of Object.entries(parsed.entries)) {
      const anchor = parse_anchor(value)
      if (anchor !== null) {
        entries[signature] = anchor
      }
    }
    return entries
  } catch {
    return {}
  }
}

function write_store(entries: Record<string, ListingAnchor>): void {
  try {
    const store: ListingAnchorStore = { version: 2, entries }
    window.sessionStorage.setItem(LISTING_ANCHOR_KEY, JSON.stringify(store))
  } catch {
    // sessionStorage unavailable: restore is a progressive enhancement only
  }
}

function read_raw_entries(): Record<string, unknown> | null {
  try {
    const raw = window.sessionStorage.getItem(LISTING_ANCHOR_KEY)
    if (raw === null) {
      return null
    }
    const parsed: unknown = JSON.parse(raw)
    if (
      !is_record(parsed)
      || parsed.version !== 2
      || !is_record(parsed.entries)
    ) {
      return null
    }
    return parsed.entries
  } catch {
    return null
  }
}

function write_raw_entries(entries: Record<string, unknown>): void {
  try {
    window.sessionStorage.setItem(LISTING_ANCHOR_KEY, JSON.stringify({
      version: 2,
      entries,
    }))
  } catch {
    // sessionStorage unavailable: the generation bump still blocks old captures.
  }
}

function signature_pane(signature: string): string | null {
  try {
    const parsed: unknown = JSON.parse(signature)
    return is_record(parsed) && typeof parsed.pane === 'string'
      ? parsed.pane
      : null
  } catch {
    return null
  }
}

export function load_listing_anchor(signature: string): ListingAnchor | null {
  return read_store()[signature] ?? null
}

export function save_listing_anchor(
  signature: string,
  anchor: ListingAnchor | null,
): void {
  const entries = read_store()
  if (anchor === null) {
    if (!(signature in entries)) {
      return
    }
    delete entries[signature]
    write_store(entries)
    return
  }
  delete entries[signature]
  entries[signature] = anchor
  const keys = Object.keys(entries)
  if (keys.length > MAX_STORED_ANCHORS) {
    for (const key of keys.slice(0, keys.length - MAX_STORED_ANCHORS)) {
      delete entries[key]
    }
  }
  write_store(entries)
}

/**
 * Remove every stored listing anchor for a pane and invalidate captures that
 * were scheduled before the reset. The generation is intentionally in-memory:
 * a reload starts with fresh callbacks and the cleared storage is enough.
 */
export function reset_listing_anchors_for_pane(pane_id: string): number {
  let removed = 0
  const entries = read_raw_entries()
  if (entries !== null) {
    let changed = false
    const next: Record<string, unknown> = {}
    for (const [signature, value] of Object.entries(entries)) {
      if (signature_pane(signature) === pane_id) {
        removed += 1
        changed = true
      } else {
        next[signature] = value
      }
    }
    if (changed) {
      write_raw_entries(next)
    }
  }
  pane_generations.set(pane_id, get_listing_anchor_generation(pane_id) + 1)
  return removed
}

export function get_listing_anchor_generation(pane_id: string): number {
  return pane_generations.get(pane_id) ?? 0
}
