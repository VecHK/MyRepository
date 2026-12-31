import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import TabularNumber, {
  formatGroupedNumber,
  formatTabularNumber,
} from '../../src/web/components/TabularNumber'

function renderNumber(padLeft?: number, padChar?: string): string {
  const props: { value: number; padLeft?: number; padChar?: string } = { value: 1 }
  if (padLeft !== undefined) props.padLeft = padLeft
  if (padChar !== undefined) props.padChar = padChar
  return renderToStaticMarkup(createElement(TabularNumber, props))
}

test('formats numbers with comma grouping', () => {
  expect(formatGroupedNumber(0)).toBe('0')
  expect(formatGroupedNumber(474)).toBe('474')
  expect(formatGroupedNumber(1234)).toBe('1,234')
  expect(formatGroupedNumber(1234567)).toBe('1,234,567')
  expect(formatGroupedNumber(-1234)).toBe('-1,234')
})

test('pads the formatted number on the left', () => {
  expect(formatTabularNumber(1, 4, '0')).toBe('0001')
  expect(formatTabularNumber(12, 4, '0')).toBe('0012')
  expect(formatTabularNumber(0, 4, '0')).toBe('0000')
  expect(formatTabularNumber(1234, 4, '0')).toBe('1,234')
  expect(formatTabularNumber(1234, 6, '0')).toBe('01,234')
  expect(formatTabularNumber(1.5, 4, '0')).toBe('01.5')
  expect(formatTabularNumber(1, 4)).toBe('0001')
  expect(formatTabularNumber(7, 4, ' ')).toBe('   7')
  expect(formatTabularNumber(1, 4, '')).toBe('1')
  expect(formatTabularNumber(1, 0, '0')).toBe('1')
  expect(formatTabularNumber(1, -2, '0')).toBe('1')
})

test('keeps a leading sign before the padding', () => {
  expect(formatTabularNumber(-1, 4, '0')).toBe('-001')
  expect(formatTabularNumber(-1234, 8, '0')).toBe('-001,234')
})

test('renders the tabular-number style and applies the padding props', () => {
  const plain = renderNumber()
  expect(plain).toContain('font-variant-numeric:tabular-nums')
  expect(plain).toContain('white-space:nowrap')
  expect(plain).toContain('>1</span>')

  expect(renderNumber(4, '0')).toContain('>0001</span>')
  expect(renderNumber(4, ' ')).toContain('>   1</span>')
  expect(renderToStaticMarkup(createElement(TabularNumber, { value: 1234567 })))
    .toContain('>1,234,567</span>')
})
