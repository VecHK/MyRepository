import { parseRawItems } from 'server/core/Item'
import type { Item, Item_raw, ItemID } from 'server/core/Item'
import type { FilterGroup } from 'server/core/ItemPool'
import { requestAction } from 'web/api/action'

const BULK_TRANSFORM_PAGE_SIZE = 200

export async function load_bulk_transform_items(
  filter_groups: readonly FilterGroup[],
  is_cancelled: () => boolean,
): Promise<Item[]> {
  const items: Item[] = []
  let after_id: ItemID | undefined

  while (!is_cancelled()) {
    const raw_items = await requestAction('listingItemAdvanced', {
      sort_by: 'id',
      desc: false,
      limit: BULK_TRANSFORM_PAGE_SIZE,
      filter_groups: [...filter_groups],
      ...(after_id === undefined ? {} : { after_id }),
    })
    const page = parseRawItems(raw_items as unknown as Item_raw[])
    items.push(...page)

    if (page.length < BULK_TRANSFORM_PAGE_SIZE) {
      break
    }
    const next_after_id = page[page.length - 1].id
    if (next_after_id === after_id) {
      throw new Error('批量转换匹配结果分页没有前进')
    }
    after_id = next_after_id
  }

  return items
}
