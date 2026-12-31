import type { CSSProperties } from 'react'

export function formatGroupedNumber(value: number): string {
  return value.toLocaleString('en-US')
}

export type TabularNumberRule =
  | { scene: 'commas' }
  | { scene: 'direct' }
  | { scene: 'padleft'; padLength: number; padChar?: string }

export type TabularNumberEffect = 'use_css' | 'use_font'

export type TabularNumberInnerAlign = 'left' | 'center' | 'right'

export type TabularNumberProps = {
  value: number
  /** Formatting rule. Defaults to direct number formatting. */
  rule?: TabularNumberRule
  /** Equal-width implementation. Defaults to CSS `tabular-nums`. */
  effect?: TabularNumberEffect
  /** Appends the `slashed-zero` font feature. */
  slashedZero?: boolean
  /** Minimum rendered width, e.g. `80` (px) or `"6ch"`. No minimum by default. */
  minWidth?: CSSProperties['minWidth']
  /** Alignment inside the minWidth box. Defaults to center; ignored without minWidth. */
  innerAlign?: TabularNumberInnerAlign
}

const DEFAULT_RULE: TabularNumberRule = { scene: 'direct' }
const DEFAULT_PAD_CHAR = '0'
const MONOSPACE_FONT_FAMILY = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

function padFormattedNumber(
  text: string,
  target_length: number,
  pad_char: string,
): string {
  const length = Number.isFinite(target_length)
    ? Math.max(0, Math.trunc(target_length))
    : 0
  if (length === 0 || pad_char === '') return text
  const sign = /^[-+]/.test(text) ? text.slice(0, 1) : ''
  const body = sign === '' ? text : text.slice(1)
  return sign + body.padStart(Math.max(0, length - sign.length), pad_char)
}

export function formatTabularNumber(
  value: number,
  rule: TabularNumberRule = DEFAULT_RULE,
): string {
  if (rule.scene === 'commas') return formatGroupedNumber(value)
  if (rule.scene === 'direct') return String(value)
  if (rule.scene === 'padleft') {
    return padFormattedNumber(String(value), rule.padLength, rule.padChar ?? DEFAULT_PAD_CHAR)
  }
  throw new TypeError('TabularNumber rule.scene 必须是 commas、direct 或 padleft')
}

export default function TabularNumber({
  value,
  rule = DEFAULT_RULE,
  effect = 'use_css',
  slashedZero = false,
  minWidth,
  innerAlign = 'center',
}: TabularNumberProps) {
  if (effect !== 'use_css' && effect !== 'use_font') {
    throw new TypeError('TabularNumber effect 必须是 use_css 或 use_font')
  }
  if (
    minWidth !== undefined
    && innerAlign !== 'left'
    && innerAlign !== 'center'
    && innerAlign !== 'right'
  ) {
    throw new TypeError('TabularNumber innerAlign 必须是 left、center 或 right')
  }
  const font_variant_numeric = effect === 'use_font'
    ? (slashedZero ? 'slashed-zero' : undefined)
    : (slashedZero ? 'tabular-nums slashed-zero' : 'tabular-nums')
  return (
    <span style={{
      display: minWidth === undefined ? undefined : 'inline-block',
      fontFamily: effect === 'use_font' ? MONOSPACE_FONT_FAMILY : undefined,
      fontVariantNumeric: font_variant_numeric,
      minWidth,
      textAlign: minWidth === undefined ? undefined : innerAlign,
      whiteSpace: 'nowrap',
    }}>
      {formatTabularNumber(value, rule)}
    </span>
  )
}
