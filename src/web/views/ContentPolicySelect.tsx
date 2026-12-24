import MenuSelect from '../components/Menu/MenuSelect'
import {
  CONTENT_POLICY_DESCRIPTIONS,
  CONTENT_POLICY_LABELS,
  CONTENT_POLICY_VALUES,
  type ContentPolicy,
} from '../content-policy'

const options = CONTENT_POLICY_VALUES.map(value => ({
  value,
  label: CONTENT_POLICY_LABELS[value],
  description: CONTENT_POLICY_DESCRIPTIONS[value],
}))

export default function ContentPolicySelect({ value, onChange }: {
  value: ContentPolicy
  onChange(value: ContentPolicy): void
}) {
  return (
    <MenuSelect
      label={`内容策略：${CONTENT_POLICY_LABELS[value]}`}
      triggerClass="content-policy-trigger"
      menuClass="content-policy-menu"
      align="top"
      value={value}
      options={options}
      onChange={next => { if (next !== value) onChange(next) }}
    >
      <span>内容策略</span>
      <strong>{CONTENT_POLICY_LABELS[value]}</strong>
      <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
        <path d="M3 6h10l-5 5z" />
      </svg>
    </MenuSelect>
  )
}
