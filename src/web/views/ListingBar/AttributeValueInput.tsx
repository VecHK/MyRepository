import MenuSelect from '../../components/Menu/MenuSelect'
import type { AttributeScalar } from './attribute-object-draft'

export const scalarTypes = [
  { value: 'string', label: '文本' },
  { value: 'number', label: '数字' },
  { value: 'boolean', label: '布尔值' },
  { value: 'null', label: '空值' },
] as const

const booleanOptions = [{ value: 'true', label: '真' }, { value: 'false', label: '假' }] as const

export function AttributeValueInput({ value, onChange }: {
  value: AttributeScalar
  onChange(value: AttributeScalar): void
}) {
  if (value.kind === 'null') return <span className="attribute-object-null-value">空值</span>
  if (value.kind === 'boolean') {
    return <MenuSelect label="布尔值" value={value.value ? 'true' : 'false'} options={booleanOptions}
      onChange={next => onChange({ kind: 'boolean', value: next === 'true' })} />
  }
  const numeric = value.kind === 'number'
  return <input aria-label="字段值" type={numeric ? 'number' : 'text'} step={numeric ? 'any' : undefined}
    placeholder={numeric ? '数字' : '值'} value={value.value}
    onChange={event => onChange({ ...value, value: event.currentTarget.value })} />
}
