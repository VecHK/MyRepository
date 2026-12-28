import type { FilterGroup, FilterRule, ItemSortField } from '../../../shared/filter'
import type { Item, ItemID } from '../../../shared/item'
import type { Tag, TagID } from '../../../shared/tag'
import { withContentPolicyFilter } from 'web/content-policy'
import { getBookTexture, type SpineDesign } from './book-texture'
import { isRelatedTagName } from './book-texture-related'
import { getSpineDesign } from './book-geometry'

export const SPINE_LIBRARY_LIMIT = 50
const SPINE_LIBRARY_QUERY_LIMIT = SPINE_LIBRARY_LIMIT + 1
const RELATED_SPINE_PAGE_SIZE = 100

export type SpineLibraryCandidate = {
  id: ItemID
  title: string
  design: SpineDesign
}

export type SpineLibraryListingPayload = {
  sort_by?: ItemSortField
  after_id?: ItemID
  desc?: boolean
  limit: number
  filter_groups: FilterGroup[]
}

export type SpineLibraryListing = (payload: SpineLibraryListingPayload) => Promise<Item[]>

function custom_spine_rule(): FilterRule {
  return {
    name: 'attribute_object_match',
    input: {
      attr_name: 'book_texture',
      match: { version: 2, mode: 'custom-spine' },
    },
    logic: 'and',
    invert: false,
  }
}

/** Search text is applied only to the general custom-spine list. */
export function build_custom_spine_filter(query = ''): FilterGroup {
  const rules: FilterRule[] = [custom_spine_rule()]
  const title = query.trim()
  if (title.length > 0) {
    rules.push({ name: 'title', input: title, logic: 'and', invert: false })
  }
  return { logic: 'and', invert: false, rules }
}

export function build_related_spine_filter(tag_id: TagID): FilterGroup {
  return {
    logic: 'and',
    invert: false,
    rules: [
      custom_spine_rule(),
      { name: 'has_tag', input: tag_id, logic: 'and', invert: false },
    ],
  }
}

export function related_tag_ids_in_order(
  tag_ids: readonly TagID[],
  tags: readonly Tag[],
): TagID[] {
  const related = new Set(
    tags
      .filter(tag => isRelatedTagName(tag.title))
      .map(tag => Number(tag.id)),
  )
  const seen = new Set<number>()
  const result: TagID[] = []
  for (const id of tag_ids) {
    const numeric = Number(id)
    if (!related.has(numeric) || seen.has(numeric)) continue
    seen.add(numeric)
    result.push(id)
  }
  return result
}

export function spine_candidate_from_item(item: Item): SpineLibraryCandidate | null {
  const design = getSpineDesign(getBookTexture(item))
  if (design === undefined) return null
  return { id: item.id, title: item.title, design }
}

/**
 * Resolve the pinned list of books related to the current item. Related tags
 * follow the current item's tag order; pages within a tag are ordered by the
 * server's update_date descending order. This list is never title-filtered.
 */
export async function load_related_spine_candidates(
  list_items: SpineLibraryListing,
  current_id: ItemID,
  related_tag_ids: readonly TagID[],
  content_filter: FilterGroup | null,
): Promise<SpineLibraryCandidate[]> {
  const result: SpineLibraryCandidate[] = []
  const seen = new Set<number>()

  for (const tag_id of related_tag_ids) {
    let after_id: ItemID | undefined
    while (true) {
      const page = await list_items({
        sort_by: 'update_date',
        desc: true,
        after_id,
        limit: RELATED_SPINE_PAGE_SIZE,
        filter_groups: withContentPolicyFilter([build_related_spine_filter(tag_id)], content_filter),
      })
      for (const item of page) {
        if (item.id === current_id || seen.has(item.id)) continue
        seen.add(item.id)
        const candidate = spine_candidate_from_item(item)
        if (candidate !== null) result.push(candidate)
      }
      if (page.length < RELATED_SPINE_PAGE_SIZE) break
      after_id = page[page.length - 1]!.id
    }
  }

  return result
}

export async function load_custom_spine_candidates(
  list_items: SpineLibraryListing,
  current_id: ItemID,
  query: string,
  content_filter: FilterGroup | null,
): Promise<SpineLibraryCandidate[]> {
  const items = await list_items({
    sort_by: 'update_date',
    desc: true,
    limit: SPINE_LIBRARY_QUERY_LIMIT,
    filter_groups: withContentPolicyFilter([build_custom_spine_filter(query)], content_filter),
  })
  const result: SpineLibraryCandidate[] = []
  const seen = new Set<number>()
  for (const item of items) {
    if (item.id === current_id || seen.has(item.id)) continue
    seen.add(item.id)
    const candidate = spine_candidate_from_item(item)
    if (candidate === null) continue
    result.push(candidate)
    if (result.length === SPINE_LIBRARY_LIMIT) break
  }
  return result
}

/** Keep the related rows at the top and drop repeated IDs from the general list. */
export function merge_spine_library(
  related: readonly SpineLibraryCandidate[],
  custom: readonly SpineLibraryCandidate[],
): { related: SpineLibraryCandidate[]; other: SpineLibraryCandidate[] } {
  const seen = new Set<number>()
  const related_section: SpineLibraryCandidate[] = []
  for (const candidate of related) {
    if (seen.has(candidate.id)) continue
    seen.add(candidate.id)
    related_section.push(candidate)
  }
  const other_section: SpineLibraryCandidate[] = []
  for (const candidate of custom) {
    if (seen.has(candidate.id)) continue
    seen.add(candidate.id)
    other_section.push(candidate)
  }
  return { related: related_section, other: other_section }
}

/** The copied spine is a deep snapshot; later source edits must not leak into it. */
export function clone_spine_design(design: SpineDesign): SpineDesign {
  return structuredClone(design)
}
