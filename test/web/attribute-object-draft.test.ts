import {
  attributeObjectDraftFromMatch,
  createEmptyAttributeObjectDraftValue,
  validateAttributeObjectDraft,
  type AttributeObjectDraft,
  type AttributeObjectDraftField,
} from '../../src/web/views/ListingBar/attribute-object-draft'

function field(
  name: string,
  value: AttributeObjectDraftField['value'],
  id = 1,
): AttributeObjectDraftField {
  return { id, name, value }
}

test('converts a valid attribute matcher between object and draft shapes', () => {
  const match = {
    label: 'example',
    version: 2,
    complete: true,
    empty: null,
    nested: {
      score: 4,
      note: 'ok',
    },
  }
  const result = validateAttributeObjectDraft(attributeObjectDraftFromMatch(match))

  expect(result.value).toEqual(match)
  expect(result.errors.size).toBe(0)
  expect(result.root_error).toBeNull()
})

test('validates field names, numbers, duplicates, and empty objects', () => {
  expect(validateAttributeObjectDraft({ fields: [] })).toMatchObject({
    value: null,
    root_error: '请至少添加一个匹配字段',
  })

  const draft: AttributeObjectDraft = {
    fields: [
      field('', { kind: 'string', value: 'x' }, 1),
      field('value', { kind: 'number', value: 'nope' }, 2),
      field('nested', { kind: 'object', fields: [] }, 3),
    ],
  }
  const result = validateAttributeObjectDraft(draft)

  expect(result.value).toBeNull()
  expect(result.errors.get(1)).toBe('请输入字段名')
  expect(result.errors.get(2)).toBe('请输入有效数字')
  expect(result.errors.get(3)).toBe('对象至少需要包含一个字段')

  const duplicate = validateAttributeObjectDraft({
    fields: [
      field('same', { kind: 'string', value: 'a' }, 1),
      field('same', { kind: 'string', value: 'b' }, 2),
    ],
  })
  expect(duplicate.value).toBeNull()
  expect(duplicate.errors.get(1)).toBe('字段名不能重复')
  expect(duplicate.errors.get(2)).toBe('字段名不能重复')
})

test('creates sensible initial values for each selectable value type', () => {
  expect(createEmptyAttributeObjectDraftValue('string')).toEqual({
    kind: 'string',
    value: '',
  })
  expect(createEmptyAttributeObjectDraftValue('number')).toEqual({
    kind: 'number',
    value: '0',
  })
  expect(createEmptyAttributeObjectDraftValue('boolean')).toEqual({
    kind: 'boolean',
    value: false,
  })
  expect(createEmptyAttributeObjectDraftValue('null')).toEqual({ kind: 'null' })
  expect(createEmptyAttributeObjectDraftValue('object')).toEqual({
    kind: 'object',
    fields: [],
  })
})
