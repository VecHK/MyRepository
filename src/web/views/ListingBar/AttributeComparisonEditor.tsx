import { VIEWED_AT } from '../../../shared/attributes'
import { NUMBER_OPERATORS } from '../../../shared/filter'
import MenuSelect from '../../components/Menu/MenuSelect'
import { AttributeValueInput, scalarTypes } from './AttributeValueInput'
import { createEmptyAttributeObjectDraftValue, parseFiniteNumber } from './attribute-object-draft'
import { dateTimeLocalToIso, isoToDateTimeLocal } from './date-time-local'
import type { AttributeComparison, RangeInput } from './filter-data'

export const dateFields = [
  { value: 'release_date', label: '发布时间' },
  { value: 'create_date', label: '创建时间' },
  { value: 'update_date', label: '更新时间' },
  { value: VIEWED_AT, label: '已读时间' },
] as const

const comparisonTypes = [...scalarTypes, { value: 'time', label: '时间（毫秒时间戳）' }] as const
export const numberOperators = NUMBER_OPERATORS.map(value => ({ value, label: value }))

export function dateRangeLabel(range: RangeInput) {
  const start = isoToDateTimeLocal(range.start_date).replace('T', ' ')
  const end = isoToDateTimeLocal(range.end_date).replace('T', ' ')
  return `${start || '…'} ~ ${end || '…'}`
}

export function describeComparison({ name, target, operator }: AttributeComparison, invert: boolean) {
  const title = `${invert ? '排除 ' : ''}${name || '属性'}`
  if (target.kind === 'time') return `${title}：${dateRangeLabel(target)}`
  if (target.kind === 'number') return `${title} ${operator} ${target.value || '…'}`
  return `${title} = ${target.kind === 'null' ? 'null' : JSON.stringify(target.value)}`
}

export function DateRangeEditor({ range, onChange }: {
  range: RangeInput
  onChange(range: RangeInput): void
}) {
  return <>
    {(['start_date', 'end_date'] as const).map(field => (
      <label className="filter-rule-field" key={field}>
        <span>{field === 'start_date' ? '开始时间' : '结束时间'}</span>
        <input type="datetime-local" value={isoToDateTimeLocal(range[field])}
          onChange={event => onChange({ ...range, [field]: dateTimeLocalToIso(event.currentTarget.value) })} />
        {range[field] && !isoToDateTimeLocal(range[field]) && <span className="filter-rule-error">时间格式无效</span>}
      </label>
    ))}
    {Date.parse(range.start_date) > Date.parse(range.end_date) &&
      <span className="filter-rule-error">结束时间早于开始时间</span>}
  </>
}

export function AttributeComparisonEditor({ input, onChange }: {
  input: AttributeComparison
  onChange(input: AttributeComparison): void
}) {
  const { target, operator } = input
  return <>
    <label className="filter-rule-field">
      属性名称
      <input value={input.name} placeholder="例如 score、rank、viewed_at"
        onChange={event => onChange({ ...input, name: event.currentTarget.value })} />
    </label>
    <label className="filter-rule-field">
      值类型
      <MenuSelect label="值类型" value={target.kind} options={comparisonTypes} onChange={kind => {
        const next = kind === 'time'
          ? { kind, start_date: '', end_date: '' }
          : createEmptyAttributeObjectDraftValue(kind)
        onChange({ name: input.name, operator: '=', target: next })
      }} />
    </label>
    {target.kind === 'number' && (
      <label className="filter-rule-field">
        比较方式
        <MenuSelect label="比较方式" value={operator} options={numberOperators}
          onChange={operator => onChange({ ...input, operator })} />
      </label>
    )}
    {target.kind === 'time'
      ? <DateRangeEditor range={target} onChange={range => onChange({ ...input, target: { kind: 'time', ...range } })} />
      : <AttributeValueInput value={target} onChange={target => onChange({ ...input, target })} />}
    {target.kind === 'number' && parseFiniteNumber(target.value) === null &&
      <span className="filter-rule-error">请输入有效数字</span>}
  </>
}
