import {
  dateTimeLocalToIso,
  isoToDateTimeLocal,
} from '../../src/web/views/ListingBar/date-time-local'

test('converts datetime-local values to ISO while keeping the local time', () => {
  expect(dateTimeLocalToIso('2026-01-15T12:30'))
    .toBe(new Date('2026-01-15T12:30').toISOString())
  expect(dateTimeLocalToIso('')).toBe('')
  expect(dateTimeLocalToIso('not-a-date')).toBe('')
})

test('formats ISO instants as local datetime-local input values', () => {
  const iso = new Date(2026, 0, 15, 12, 30).toISOString()
  expect(isoToDateTimeLocal(iso)).toBe('2026-01-15T12:30')
  expect(isoToDateTimeLocal('')).toBe('')
  expect(isoToDateTimeLocal('not-a-date')).toBe('')
})
