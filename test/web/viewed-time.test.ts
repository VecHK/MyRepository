import {
  viewedAtInputIsValid,
  viewedAtInputTimestamp,
  viewedAtInputValue,
} from '../../src/web/views/Library/shared/viewed-time'

test('formats a stored viewed_at, or now when absent, for a datetime-local input', () => {
  const stored = new Date(2026, 0, 15, 12, 30)
  const now = new Date(2026, 1, 20, 8, 45)
  expect(viewedAtInputValue(stored.getTime(), now.getTime())).toBe('2026-01-15T12:30')
  expect(viewedAtInputValue(null, now.getTime())).toBe('2026-02-20T08:45')
})

test('parses datetime-local values as local time and rejects empty or invalid input', () => {
  expect(viewedAtInputTimestamp('2026-01-15T12:30')).toBe(new Date(2026, 0, 15, 12, 30).getTime())
  expect(viewedAtInputTimestamp('')).toBeNull()
  expect(viewedAtInputTimestamp('not-a-date')).toBeNull()
  expect(viewedAtInputTimestamp('999999-01-01T00:00')).toBeNull()
})

test('an empty datetime-local value is valid and means clearing viewed_at', () => {
  expect(viewedAtInputIsValid('')).toBe(true)
  expect(viewedAtInputIsValid('2026-01-15T12:30')).toBe(true)
  expect(viewedAtInputIsValid('not-a-date')).toBe(false)
})
