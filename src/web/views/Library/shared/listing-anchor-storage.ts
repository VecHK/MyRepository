import type { ItemID } from 'server/core/Item'

export type ListingAnchor = {
  item_id: ItemID
  /** Item top relative to the visual viewport top. CoverFlow ignores this. */
  offset: number
}

type ListingAnchorStore = {
  version: 1
  entries: Record<string, ListingAnchor>
}

const LISTING_ANCHOR_KEY = 'library-listing-anchors-v1'
const MAX_STORED_ANCHORS = 20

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
  return {
    item_id: value.item_id as ItemID,
    offset: value.offset,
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
      || parsed.version !== 1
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
    const store: ListingAnchorStore = { version: 1, entries }
    window.sessionStorage.setItem(LISTING_ANCHOR_KEY, JSON.stringify(store))
  } catch {
    // sessionStorage unavailable: restore is a progressive enhancement only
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
