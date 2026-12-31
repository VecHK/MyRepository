export function formatGroupedNumber(value: number): string {
  return value.toLocaleString('en-US')
}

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
  pad_left = 0,
  pad_char = '0',
): string {
  return padFormattedNumber(formatGroupedNumber(value), pad_left, pad_char)
}

export type TabularNumberProps = {
  value: number
  /** Minimum formatted width; the sign and grouping separators count toward it. */
  padLeft?: number
  /** Left-padding text. Defaults to `"0"`. */
  padChar?: string
}

export default function TabularNumber({
  value,
  padLeft = 0,
  padChar = '0',
}: TabularNumberProps) {
  return (
    <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
      {formatTabularNumber(value, padLeft, padChar)}
    </span>
  )
}
