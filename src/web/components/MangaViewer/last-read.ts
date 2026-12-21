import { itemID } from '../../../shared/item'
import type { ItemID } from '../../../shared/item'

export const LAST_READ_POSITION_ATTRIBUTE = 'last_read_position'

export function normalizeLastReadPosition(
  value: unknown,
  page_ids: readonly ItemID[],
): ItemID | null {
  let numeric: number
  if (typeof value === 'number') {
    numeric = value
  } else if (typeof value === 'string' && value.trim() !== '') {
    numeric = Number(value)
  } else {
    return null
  }

  if (!Number.isSafeInteger(numeric) || numeric < 0) {
    return null
  }

  const page_id = itemID(numeric)
  return page_ids.includes(page_id) ? page_id : null
}
