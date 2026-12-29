import { parseRawItems } from '../../../shared/item'
import type { Item, Item_raw } from '../../../shared/item'
import type { FilterGroup, ItemSortField } from '../../../shared/filter'
import { requestAction } from 'web/api/action'

export async function loadHomeListing(
  filter_groups: FilterGroup[],
  sort_by: ItemSortField,
  desc: boolean,
  limit: number,
): Promise<Item[]> {
  const raw_items = await requestAction('listingItemAdvanced', {
    filter_groups,
    sort_by,
    desc,
    limit,
  })
  return parseRawItems(raw_items as unknown as Item_raw[])
}
