import { MAX_DATE_MS } from '../../../../shared/attributes'
import { dateTimeLocalToIso, isoToDateTimeLocal } from '../../ListingBar/date-time-local'

export function viewedAtInputValue(viewed_at: number | null, now: number): string {
  return isoToDateTimeLocal(new Date(viewed_at ?? now).toISOString())
}

export function viewedAtInputTimestamp(value: string): number | null {
  const iso = dateTimeLocalToIso(value)
  if (iso === '') return null
  const timestamp = Date.parse(iso)
  return Number.isInteger(timestamp) && Math.abs(timestamp) <= MAX_DATE_MS ? timestamp : null
}
