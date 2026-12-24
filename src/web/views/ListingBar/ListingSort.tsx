import { useRef, useState } from 'react'
import { VIEWED_AT } from '../../../shared/attributes'
import type { ItemIndexedField, ItemSortField } from '../../../shared/filter'
import MenuSelect from '../../components/Menu/MenuSelect'
import { TextInputPopover } from '../Library/shared/ItemRenamePopover'
import type { ListingData } from './listing-data'

type SortChoice = ItemIndexedField | typeof VIEWED_AT | 'rank' | 'custom' | 'edit'

const options: { value: SortChoice; label: string; description?: string }[] = [
  { label: 'ID', value: 'id' },
  { label: '发布时间', value: 'release_date' },
  { label: '更新时间', value: 'update_date' },
  { label: '创建时间', value: 'create_date' },
  { label: '已读时间', value: VIEWED_AT, description: '仅显示有已读时间的项目' },
  { label: 'Rank', value: 'rank', description: '仅显示有 rank 值的项目' },
]

function choiceOf(field: ItemSortField): SortChoice {
  if (typeof field === 'string') return field
  return field.name === VIEWED_AT || field.name === 'rank' ? field.name : 'custom'
}

export default function ListingSort({ data, onChange }: {
  data: ListingData
  onChange(data: ListingData): void
}) {
  const anchor = useRef<HTMLDivElement>(null)
  const [editing, setEditing] = useState(false)
  const { desc, sort_by } = data
  const choice = choiceOf(sort_by)
  const name = typeof sort_by === 'object' ? sort_by.name : ''
  const label = options.find(option => option.value === choice)?.label ?? `属性 ${name}`
  const choices = [...options]
  if (choice === 'custom') choices.push({ value: 'custom', label, description: '仅显示有值的项目' })
  choices.push({ value: 'edit', label: '其他属性…', description: '输入顶层属性名，仅显示有值的项目' })

  function choose(next: SortChoice) {
    if (next === 'edit') return setEditing(true)
    if (next === 'custom') return
    const field: ItemSortField = next === 'rank' || next === VIEWED_AT ? { kind: 'attribute', name: next } : next
    onChange({ ...data, sort_by: field })
  }

  return (
    <div ref={anchor} className="listing-option-group">
      <button type="button" className="listing-option listing-option-tool"
        onClick={() => onChange({ ...data, desc: !desc })}>
        {desc ? '倒序' : '正序'}
      </button>
      <span className="listing-option-divider" aria-hidden="true">|</span>
      <MenuSelect label={`按${label}排序`} triggerClass="listing-option listing-option-tool"
        menuClass="listing-sort-menu" value={choice} options={choices} onChange={choose}>
        <span className="listing-sort-label" title={label}>按{label}排序</span>
      </MenuSelect>
      {editing && (
        <TextInputPopover anchor={{ kind: 'element', ref: anchor }} preferred_side="bottom"
          initial_value={name} placeholder="属性名称，例如 score" dialog_label="按属性排序"
          input_label="属性名称" confirm_label="确定" cancel_label="取消" on_cancel={() => setEditing(false)}
          on_submit={name => {
            setEditing(false)
            onChange({ ...data, sort_by: { kind: 'attribute', name } })
          }} />
      )}
    </div>
  )
}
