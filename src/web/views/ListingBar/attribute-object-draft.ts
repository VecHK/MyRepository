import type { AttributeObjectMatch } from '../../../shared/filter'

export type AttributeScalar =
  | { kind: 'string'; value: string }
  | { kind: 'number'; value: string }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'null' }

export type AttributeObjectDraftValue =
  | AttributeScalar
  | { kind: 'object'; fields: AttributeObjectDraftField[] }

export type AttributeObjectDraftField = {
  id: number
  name: string
  value: AttributeObjectDraftValue
}

export type AttributeObjectDraft = {
  fields: AttributeObjectDraftField[]
}

export type AttributeObjectDraftValidation = {
  value: AttributeObjectMatch | null
  errors: ReadonlyMap<number, string>
  root_error: string | null
}

let next_field_id = 0

function field_id(): number {
  next_field_id += 1
  return next_field_id
}

export function createAttributeObjectDraftField(): AttributeObjectDraftField {
  return {
    id: field_id(),
    name: '',
    value: { kind: 'string', value: '' },
  }
}

export function createEmptyAttributeObjectDraftValue(kind: AttributeScalar['kind']): AttributeScalar
export function createEmptyAttributeObjectDraftValue(kind: AttributeObjectDraftValue['kind']): AttributeObjectDraftValue
export function createEmptyAttributeObjectDraftValue(
  kind: AttributeObjectDraftValue['kind'],
): AttributeObjectDraftValue {
  if (kind === 'boolean') {
    return { kind, value: false }
  }
  if (kind === 'number') {
    return { kind, value: '0' }
  }
  if (kind === 'null') {
    return { kind }
  }
  if (kind === 'object') {
    return { kind, fields: [] }
  }
  return { kind: 'string', value: '' }
}

function draft_value_from_match(
  value: AttributeObjectMatch[string],
): AttributeObjectDraftValue {
  if (typeof value === 'string') {
    return { kind: 'string', value }
  }
  if (typeof value === 'number') {
    return { kind: 'number', value: String(value) }
  }
  if (typeof value === 'boolean') {
    return { kind: 'boolean', value }
  }
  if (value === null) {
    return { kind: 'null' }
  }
  return {
    kind: 'object',
    fields: Object.entries(value).map(([name, nested]) => ({
      id: field_id(),
      name,
      value: draft_value_from_match(nested),
    })),
  }
}

export function attributeObjectDraftFromMatch(
  match: AttributeObjectMatch,
): AttributeObjectDraft {
  return {
    fields: Object.entries(match).map(([name, value]) => ({
      id: field_id(),
      name,
      value: draft_value_from_match(value),
    })),
  }
}

export function validateAttributeObjectDraft(
  draft: AttributeObjectDraft,
): AttributeObjectDraftValidation {
  const errors = new Map<number, string>()
  const INVALID = Symbol('invalid')

  function build_fields(
    fields: ReadonlyArray<AttributeObjectDraftField>,
  ): AttributeObjectMatch | typeof INVALID {
    if (fields.length === 0) {
      return INVALID
    }

    const name_counts = new Map<string, number>()
    for (const field of fields) {
      if (field.name !== '') {
        name_counts.set(field.name, (name_counts.get(field.name) ?? 0) + 1)
      }
    }

    const result: AttributeObjectMatch = {}
    let valid = true
    for (const field of fields) {
      if (field.name === '') {
        errors.set(field.id, '请输入字段名')
        valid = false
        continue
      }
      if ((name_counts.get(field.name) ?? 0) > 1) {
        errors.set(field.id, '字段名不能重复')
        valid = false
        continue
      }

      const built = build_value(field.value, field.id)
      if (built === INVALID) {
        valid = false
        continue
      }
      result[field.name] = built
    }

    return valid ? result : INVALID
  }

  function build_value(
    value: AttributeObjectDraftValue,
    owner_field_id: number,
  ): AttributeObjectMatch[string] | typeof INVALID {
    if (value.kind === 'string') {
      return value.value
    }
    if (value.kind === 'boolean') {
      return value.value
    }
    if (value.kind === 'null') {
      return null
    }
    if (value.kind === 'number') {
      const parsed = parseFiniteNumber(value.value)
      if (parsed === null) {
        errors.set(owner_field_id, '请输入有效数字')
        return INVALID
      }
      return parsed
    }

    if (value.fields.length === 0) {
      errors.set(owner_field_id, '对象至少需要包含一个字段')
      return INVALID
    }
    return build_fields(value.fields)
  }

  const value = build_fields(draft.fields)
  return {
    value: value === INVALID ? null : value,
    errors,
    root_error: draft.fields.length === 0
      ? '请至少添加一个匹配字段'
      : null,
  }
}

export function parseFiniteNumber(value: string): number | null {
  const trimmed = value.trim()
  if (trimmed === '') {
    return null
  }
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : null
}
