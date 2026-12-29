import { parseRawItems } from '../../../shared/item'
import type { Item, ItemID, Item_raw } from '../../../shared/item'
import type { FilterGroup } from '../../../shared/filter'
import type { BulkStep, BulkTagStep } from '../../../shared/bulk-transform-steps'
import { requestAction } from 'web/api/action'
import { plan_bulk_transform } from './bulk-transform'

export const BULK_TRANSFORM_SCAN_PAGE_SIZE = 1000
export const BULK_TRANSFORM_PREVIEW_LIMIT = 100

export async function scan_bulk_transform_ids({
  filter_groups,
  steps,
  is_cancelled,
  on_progress,
  on_page,
}: {
  filter_groups: readonly FilterGroup[]
  steps?: readonly BulkTagStep[]
  is_cancelled: () => boolean
  on_progress?: (seen_count: number) => void
  on_page?: (
    page_ids: readonly ItemID[],
    matched_ids: readonly ItemID[],
  ) => void
}): Promise<ItemID[]> {
  const ids: ItemID[] = []
  let after_id: ItemID | undefined

  while (!is_cancelled()) {
    const page = await requestAction('listingItemAdvancedIds', {
      sort_by: 'id',
      desc: false,
      limit: BULK_TRANSFORM_SCAN_PAGE_SIZE,
      filter_groups: [...filter_groups],
      ...(steps === undefined ? {} : { steps: [...steps] }),
      ...(after_id === undefined ? {} : { after_id }),
    })
    if (is_cancelled()) {
      break
    }

    ids.push(...page)
    on_page?.(page, ids)
    on_progress?.(ids.length)

    if (page.length < BULK_TRANSFORM_SCAN_PAGE_SIZE) {
      break
    }
    const next_after_id = page[page.length - 1]
    if (next_after_id === after_id) {
      throw new Error('批量转换查询分页没有前进')
    }
    after_id = next_after_id
  }

  return ids
}

export async function load_bulk_transform_items_by_ids(
  ids: readonly ItemID[],
): Promise<Item[]> {
  const raw_items = await requestAction('getItems', [...ids])
  return parseRawItems(raw_items as unknown as Item_raw[])
}

export async function scan_bulk_transform_planned_ids({
  ids,
  steps,
  is_cancelled,
  on_progress,
}: {
  ids: readonly ItemID[]
  steps: readonly BulkStep[]
  is_cancelled: () => boolean
  on_progress?: (planned_count: number) => void
}): Promise<ItemID[]> {
  const planned: ItemID[] = []

  for (let offset = 0; offset < ids.length; offset += BULK_TRANSFORM_SCAN_PAGE_SIZE) {
    if (is_cancelled()) {
      break
    }
    const chunk = ids.slice(offset, offset + BULK_TRANSFORM_SCAN_PAGE_SIZE)
    const items = await load_bulk_transform_items_by_ids(chunk)
    if (is_cancelled()) {
      break
    }
    const plans = plan_bulk_transform(items, steps)
    planned.push(...plans.map(plan => plan.item.id))
    on_progress?.(planned.length)
  }

  return planned
}
