import { useEffect, useRef, useState } from 'react'
import MenuSelect from '../../components/Menu/MenuSelect'
import { AttributeValueInput, scalarTypes } from './AttributeValueInput'

import { parseAttributeMatcher } from './filter-data'
import {
  attributeObjectDraftFromMatch,
  createAttributeObjectDraftField,
  createEmptyAttributeObjectDraftValue,
  validateAttributeObjectDraft,
  type AttributeObjectDraft,
  type AttributeObjectDraftField,
  type AttributeObjectDraftValidation,
} from './attribute-object-draft'

const objectTypes = [...scalarTypes, { value: 'object', label: '嵌套对象' }] as const

function AttributeObjectFieldsEditor({
  fields,
  validation,
  onChange,
  nested = false,
}: {
  fields: AttributeObjectDraftField[]
  validation: AttributeObjectDraftValidation
  onChange(fields: AttributeObjectDraftField[]): void
  nested?: boolean
}) {
  return (
    <div className="attribute-object-fields">
      {fields.map((field, index) => {
        const line_error = validation.errors.get(field.id)
        const update_field = (next: AttributeObjectDraftField) => {
          onChange(fields.map((current, current_index) => (
            current_index === index ? next : current
          )))
        }

        return (
          <div className="attribute-object-field" key={field.id}>
            <div className="attribute-object-field-row">
              <input
                className="attribute-object-field-name"
                aria-label="字段名"
                placeholder="字段名"
                value={field.name}
                onChange={event => update_field({
                  ...field,
                  name: event.currentTarget.value,
                })}
              />
              <MenuSelect
                label="值类型"
                value={field.value.kind}
                options={objectTypes}
                onChange={kind => update_field({
                  ...field,
                  value: createEmptyAttributeObjectDraftValue(kind),
                })}
              />
              {field.value.kind === 'object'
                ? <span className="attribute-object-object-value">嵌套对象 · {field.value.fields.length} 个字段</span>
                : <AttributeValueInput value={field.value} onChange={value => update_field({ ...field, value })} />}
              <button
                type="button"
                className="attribute-object-remove"
                aria-label={`删除字段${field.name === '' ? '' : ` ${field.name}`}`}
                onClick={() => {
                  onChange(fields.filter((_, current_index) => current_index !== index))
                }}
              >删除</button>
            </div>
            {line_error !== undefined && (
              <div className="filter-rule-error attribute-object-field-error">
                {line_error}
              </div>
            )}
            {field.value.kind === 'object' && (
              <div className="attribute-object-children">
                <AttributeObjectFieldsEditor
                  fields={field.value.fields}
                  validation={validation}
                  nested
                  onChange={child_fields => update_field({
                    ...field,
                    value: { kind: 'object', fields: child_fields },
                  })}
                />
              </div>
            )}
          </div>
        )
      })}
      <button
        type="button"
        className="attribute-object-add"
        onClick={() => onChange([...fields, createAttributeObjectDraftField()])}
      >{nested ? '+ 添加子字段' : '+ 添加字段'}</button>
    </div>
  )
}

function draft_from_match_string(match: string): AttributeObjectDraft {
  const parsed = match.trim() === '' ? null : parseAttributeMatcher(match)
  return parsed === null
    ? { fields: [] }
    : attributeObjectDraftFromMatch(parsed)
}

export function describeAttributeObjectFilter(
  input: { attr_name: string; match: string },
  invert: boolean,
): string {
  const actor = input.attr_name || '...'
  const parsed = parseAttributeMatcher(input.match)
  const suffix = parsed === null
    ? input.match.trim() === ''
      ? '（未设置对象）'
      : '（内容有误）'
    : `（${Object.keys(parsed).length} 个字段）`
  return `属性对象${invert ? '不' : ''}匹配：${actor}${suffix}`
}

export default function AttributeObjectFilterEditor({
  attr_name,
  match,
  onChange,
}: {
  attr_name: string
  match: string
  onChange(patch: { attr_name?: string; match?: string }): void
}) {
  const invalid_source = match.trim() !== '' && parseAttributeMatcher(match) === null
  const [draft, setDraft] = useState<AttributeObjectDraft>(() => draft_from_match_string(match))
  const last_match_ref = useRef(match)

  useEffect(() => {
    if (match === last_match_ref.current) {
      return
    }
    last_match_ref.current = match
    setDraft(draft_from_match_string(match))
  }, [match])

  const validation = validateAttributeObjectDraft(draft)

  function apply_draft(next: AttributeObjectDraft) {
    setDraft(next)
    const next_validation = validateAttributeObjectDraft(next)
    if (next_validation.value !== null) {
      const next_match = JSON.stringify(next_validation.value)
      last_match_ref.current = next_match
      onChange({ match: next_match })
    } else if (next.fields.length === 0) {
      last_match_ref.current = ''
      onChange({ match: '' })
    }
  }

  function clear_source() {
    last_match_ref.current = ''
    setDraft({ fields: [] })
    onChange({ match: '' })
  }

  if (invalid_source) {
    return (
      <div className="attribute-object-editor">
        <div className="attribute-object-invalid">
          当前匹配内容不是有效的对象，无法用字段编辑器显示。
        </div>
        <button
          type="button"
          className="attribute-object-clear-invalid"
          onClick={clear_source}
        >清空并重新编辑</button>
      </div>
    )
  }

  return (
    <div className="attribute-object-editor">
      <label className="filter-rule-field">
        <span>属性名</span>
        <input
          value={attr_name}
          placeholder="例如 book_texture"
          onChange={event => onChange({ attr_name: event.currentTarget.value })}
        />
      </label>
      <div className="filter-rule-field">
        <span>匹配对象</span>
        <AttributeObjectFieldsEditor
          fields={draft.fields}
          validation={validation}
          onChange={fields => apply_draft({ fields })}
        />
      </div>
      {validation.root_error !== null && (
        <div className="filter-rule-error">{validation.root_error}</div>
      )}
      {attr_name.trim() === '' && (
        <div className="filter-rule-error">请输入属性名</div>
      )}
    </div>
  )
}
