export function formatGroupedNumber(value: number): string {
  return value.toLocaleString('en-US')
}

export default function TabularNumber({ value }: { value: number }) {
  return (
    <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
      {formatGroupedNumber(value)}
    </span>
  )
}
