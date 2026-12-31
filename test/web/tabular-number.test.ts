import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import TabularNumber, {
  formatGroupedNumber,
  formatTabularNumber,
} from '../../src/web/components/TabularNumber'

function renderNumber(props: Record<string, unknown> = {}): string {
  return renderToStaticMarkup(createElement(TabularNumber, { value: 1, ...props }))
}

test('formats numbers with comma grouping', () => {
  expect(formatGroupedNumber(0)).toBe('0')
  expect(formatGroupedNumber(474)).toBe('474')
  expect(formatGroupedNumber(1234)).toBe('1,234')
  expect(formatGroupedNumber(1234567)).toBe('1,234,567')
  expect(formatGroupedNumber(-1234)).toBe('-1,234')
})

test('formats commas, direct and padleft rule scenes; direct is the default', () => {
  expect(formatTabularNumber(1234567)).toBe('1234567')
  expect(formatTabularNumber(1234567, { scene: 'direct' })).toBe('1234567')
  expect(formatTabularNumber(1234567, { scene: 'commas' })).toBe('1,234,567')
  expect(formatTabularNumber(1234, { scene: 'commas' })).toBe('1,234')
  expect(formatTabularNumber(1234567, { scene: 'direct' })).toBe('1234567')
  expect(formatTabularNumber(-1234, { scene: 'direct' })).toBe('-1234')
  expect(formatTabularNumber(1.5, { scene: 'direct' })).toBe('1.5')

  expect(formatTabularNumber(40, { scene: 'padleft', padLength: 4, padChar: '0' })).toBe('0040')
  expect(formatTabularNumber(40, { scene: 'padleft', padLength: 4 })).toBe('0040')
  expect(formatTabularNumber(40, { scene: 'padleft', padLength: 4, padChar: ' ' })).toBe('  40')
  expect(formatTabularNumber(40, { scene: 'padleft', padLength: 4, padChar: '' })).toBe('40')
  expect(formatTabularNumber(40, { scene: 'padleft', padLength: 0, padChar: '0' })).toBe('40')
  expect(formatTabularNumber(40, { scene: 'padleft', padLength: -2, padChar: '0' })).toBe('40')
  expect(formatTabularNumber(1234, { scene: 'padleft', padLength: 6, padChar: '0' })).toBe('001234')
  expect(formatTabularNumber(-40, { scene: 'padleft', padLength: 4, padChar: '0' })).toBe('-040')
  expect(formatTabularNumber(1.5, { scene: 'padleft', padLength: 4, padChar: '0' })).toBe('01.5')
})

test('rejects an unknown rule scene at runtime', () => {
  expect(() => formatTabularNumber(1, { scene: 'percent' } as never)).toThrow(/scene/)
})

test('renders direct numbers with CSS tabular numerals by default', () => {
  const html = renderNumber({ value: 1234567 })
  expect(html).toContain('font-variant-numeric:tabular-nums')
  expect(html).toContain('white-space:nowrap')
  expect(html).toContain('>1234567</span>')
  expect(html).not.toContain('font-family')
  expect(html).not.toContain('min-width')
  expect(html).not.toContain('display:inline-block')
})

test('renders the selected rule scene', () => {
  expect(renderNumber({ value: 1234567, rule: { scene: 'commas' } })).toContain('>1,234,567</span>')
  expect(renderNumber({ value: 1234567, rule: { scene: 'direct' } })).toContain('>1234567</span>')
  expect(renderNumber({
    value: 40,
    rule: { scene: 'padleft', padLength: 4, padChar: '0' },
  })).toContain('>0040</span>')
})

test('effect=use_font switches to a monospace font without tabular-nums', () => {
  const html = renderNumber({ value: 1234567, effect: 'use_font' })
  expect(html).toContain('font-family:ui-monospace, SFMono-Regular, Menlo, Consolas, monospace')
  expect(html).toContain('white-space:nowrap')
  expect(html).not.toContain('font-variant-numeric')
  expect(html).toContain('>1234567</span>')
})

test('slashedZero appends slashed-zero to the active numeric strategy', () => {
  const css = renderNumber({ value: 1002003, slashedZero: true })
  expect(css).toContain('font-variant-numeric:tabular-nums slashed-zero')

  const font = renderNumber({ value: 1002003, effect: 'use_font', slashedZero: true })
  expect(font).toContain('font-family:ui-monospace, SFMono-Regular, Menlo, Consolas, monospace')
  expect(font).toContain('font-variant-numeric:slashed-zero')
  expect(font).not.toContain('tabular-nums')
})

test('minWidth applies only when provided and uses inline-block', () => {
  const plain = renderNumber({ value: 1 })
  expect(plain).not.toContain('min-width')
  expect(plain).not.toContain('display:inline-block')

  const px = renderNumber({ value: 1, minWidth: 80 })
  expect(px).toContain('display:inline-block')
  expect(px).toContain('min-width:80px')
  expect(px).toContain('text-align:center')

  const ch = renderNumber({ value: 1, minWidth: '8ch' })
  expect(ch).toContain('display:inline-block')
  expect(ch).toContain('min-width:8ch')
  expect(ch).toContain('text-align:center')
})

test('innerAlign defaults to center and supports left and right inside minWidth', () => {
  const left = renderNumber({ value: 1, minWidth: '8ch', innerAlign: 'left' })
  expect(left).toContain('text-align:left')
  const center = renderNumber({ value: 1, minWidth: '8ch', innerAlign: 'center' })
  expect(center).toContain('text-align:center')
  const right = renderNumber({ value: 1, minWidth: '8ch', innerAlign: 'right' })
  expect(right).toContain('text-align:right')

  const ignored = renderNumber({ value: 1, innerAlign: 'right' })
  expect(ignored).not.toContain('text-align')
  expect(ignored).not.toContain('display:inline-block')
})

test('combines rule, effect, slashedZero, minWidth and innerAlign', () => {
  const html = renderNumber({
    value: 1002003,
    rule: { scene: 'direct' },
    effect: 'use_font',
    slashedZero: true,
    minWidth: 120,
    innerAlign: 'right',
  })
  expect(html).toContain('display:inline-block')
  expect(html).toContain('font-family:ui-monospace, SFMono-Regular, Menlo, Consolas, monospace')
  expect(html).toContain('font-variant-numeric:slashed-zero')
  expect(html).toContain('min-width:120px')
  expect(html).toContain('text-align:right')
  expect(html).toContain('>1002003</span>')
  expect(html).not.toContain('tabular-nums')
})

test('rejects an unknown effect at runtime', () => {
  expect(() => renderNumber({ effect: 'use_wrong' })).toThrow(/effect/)
})

test('rejects an unknown innerAlign when minWidth is set', () => {
  expect(() => renderNumber({
    value: 1,
    minWidth: 80,
    innerAlign: 'middle',
  })).toThrow(/innerAlign/)
})
