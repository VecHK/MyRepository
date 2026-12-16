import { getHomeDateRange } from '../../src/web/views/Home/home-date-range'

function expect_local_range(
  range: { start_date: string | null, end_date: string | null },
  start: Date,
  end: Date,
) {
  expect(new Date(range.start_date)).toEqual(start)
  expect(new Date(range.end_date)).toEqual(end)
}

test('current natural week runs Monday through Sunday', () => {
  const range = getHomeDateRange('week', new Date(2026, 11, 12, 12, 0, 0))
  expect_local_range(
    range,
    new Date(2026, 11, 7, 0, 0, 0, 0),
    new Date(2026, 11, 13, 23, 59, 59, 999),
  )
})

test('current natural month uses the real month length', () => {
  expect_local_range(
    getHomeDateRange('month', new Date(2026, 1, 10, 12)),
    new Date(2026, 1, 1, 0, 0, 0, 0),
    new Date(2026, 1, 28, 23, 59, 59, 999),
  )
  expect_local_range(
    getHomeDateRange('month', new Date(2024, 1, 10, 12)),
    new Date(2024, 1, 1, 0, 0, 0, 0),
    new Date(2024, 1, 29, 23, 59, 59, 999),
  )
  expect_local_range(
    getHomeDateRange('month', new Date(2026, 3, 10, 12)),
    new Date(2026, 3, 1, 0, 0, 0, 0),
    new Date(2026, 3, 30, 23, 59, 59, 999),
  )
  expect_local_range(
    getHomeDateRange('month', new Date(2026, 11, 10, 12)),
    new Date(2026, 11, 1, 0, 0, 0, 0),
    new Date(2026, 11, 31, 23, 59, 59, 999),
  )
})

test('current natural year covers January through December', () => {
  expect_local_range(
    getHomeDateRange('year', new Date(2026, 6, 1, 12)),
    new Date(2026, 0, 1, 0, 0, 0, 0),
    new Date(2026, 11, 31, 23, 59, 59, 999),
  )
})

test('current natural quarter covers three calendar months', () => {
  expect_local_range(
    getHomeDateRange('quarter', new Date(2026, 1, 10, 12)),
    new Date(2026, 0, 1, 0, 0, 0, 0),
    new Date(2026, 2, 31, 23, 59, 59, 999),
  )
  expect_local_range(
    getHomeDateRange('quarter', new Date(2026, 3, 1, 12)),
    new Date(2026, 3, 1, 0, 0, 0, 0),
    new Date(2026, 5, 30, 23, 59, 59, 999),
  )
  expect_local_range(
    getHomeDateRange('quarter', new Date(2026, 9, 15, 12)),
    new Date(2026, 9, 1, 0, 0, 0, 0),
    new Date(2026, 11, 31, 23, 59, 59, 999),
  )
})

test('all period has no date bounds', () => {
  expect(getHomeDateRange('all', new Date(2026, 6, 1, 12))).toEqual({
    start_date: null,
    end_date: null,
  })
})
