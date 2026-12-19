import { formatGroupedNumber } from '../../src/web/components/TabularNumber'

test('formats numbers with comma grouping', () => {
  expect(formatGroupedNumber(0)).toBe('0')
  expect(formatGroupedNumber(474)).toBe('474')
  expect(formatGroupedNumber(1234)).toBe('1,234')
  expect(formatGroupedNumber(1234567)).toBe('1,234,567')
  expect(formatGroupedNumber(-1234)).toBe('-1,234')
})
