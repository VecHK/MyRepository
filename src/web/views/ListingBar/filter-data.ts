import type { TagOption } from '../sidebar'
import type {
  AttributeObjectMatch,
  ChildCountOperator,
  FilterGroup,
  FilterRule,
  FilterRuleLogic,
  ItemDateField,
} from '../../../server/core/ItemPool'

type DefineClientFilterValue<Input> = {
  invert: boolean
  logic: FilterRuleLogic
  input: Input
}

type DefineClientFilterRule<Type, Input> = {
  id: number
  type: Type
  init_value: DefineClientFilterValue<Input>
}

export type ClientFilterRule =
  DefineClientFilterRule<'has_tag', TagOption[]> |
  DefineClientFilterRule<'title', string> |
  DefineClientFilterRule<'top_parent', null> |
  DefineClientFilterRule<'empty_release_date', null> |
  DefineClientFilterRule<'tagname_contains', string> |
  DefineClientFilterRule<'attribute_equal', {
    name: string,
    value: string,
  }> |
  DefineClientFilterRule<'attribute_exists', string> |
  DefineClientFilterRule<'child_count', {
    operator: ChildCountOperator,
    value: string,
  }> |
  DefineClientFilterRule<'attribute_object_match', {
    attr_name: string,
    match: string,
  }> |
  DefineClientFilterRule<'date_range', {
    field: ItemDateField,
    start_date: string,
    end_date: string,
  }>

export type ClientFilterRuleType = ClientFilterRule['type']
export type ClientFilterValue<K extends ClientFilterRuleType> =
  Extract<ClientFilterRule, { type: K }>['init_value'] extends infer V ? V : never
export type ClientFilterValueInput<K extends ClientFilterRuleType> =
  Extract<ClientFilterRule, { type: K }>['init_value']['input'] extends infer V ? V : never

type ClientFilterValueMap = {
  [K in ClientFilterRuleType]: ClientFilterValue<K>
}

export type ClientFilterValueTable = {
  [id: number]: ClientFilterValueMap[keyof ClientFilterValueMap]
}

export type ClientFilterValues = ClientFilterValue<keyof ClientFilterValueMap>

export function getClientFilterValue<
  T extends ClientFilterRuleType,
  I extends ClientFilterValueInput<T>,
>(
  value_table: ClientFilterValueTable,
  rule: DefineClientFilterRule<T, I>,
) {
  if (Reflect.has(value_table, rule.id)) {
    return value_table[rule.id] as DefineClientFilterValue<I>
  } else {
    return rule.init_value
  }
}

export type { DefineClientFilterRule, DefineClientFilterValue }

export const CHILD_COUNT_OPERATORS: ReadonlyArray<ChildCountOperator> = [
  '=',
  '<',
  '<=',
  '>',
  '>=',
]

export function parseChildCountValue(value: string): number | null {
  const trimmed = value.trim()
  if (trimmed === '') {
    return null
  }
  const parsed = Number(trimmed)
  if (!Number.isFinite(parsed) || parsed < 0) {
    return null
  }
  return parsed
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseAttributeMatchObject(value: unknown): AttributeObjectMatch | null {
  if (!isPlainObject(value)) {
    return null
  }
  const entries = Object.entries(value)
  if (entries.length === 0) {
    return null
  }
  const result: AttributeObjectMatch = {}
  for (const [key, field] of entries) {
    if (
      typeof field === 'string' ||
      typeof field === 'boolean' ||
      field === null
    ) {
      result[key] = field
    } else if (typeof field === 'number') {
      if (!Number.isFinite(field)) {
        return null
      }
      result[key] = field
    } else if (isPlainObject(field)) {
      const nested = parseAttributeMatchObject(field)
      if (nested === null) {
        return null
      }
      result[key] = nested
    } else {
      return null
    }
  }
  return result
}

export function parseAttributeMatcher(value: string): AttributeObjectMatch | null {
  if (value.trim() === '') {
    return null
  }
  try {
    return parseAttributeMatchObject(JSON.parse(value) as unknown)
  } catch {
    return null
  }
}

export function buildServerFilterGroups(
  value_table: ClientFilterValueTable,
  client_filter_rules: ClientFilterRule[],
): FilterGroup[] {
  type MiddleRule = {
    type: 'simple' | 'group'
    rules: FilterRule[]
  }

  const middle: MiddleRule[] = client_filter_rules.map(rule => {
    const value = (
      Reflect.has(value_table, rule.id)
        ? value_table[rule.id]
        : (rule as { init_value: unknown }).init_value
    ) as any

    if (rule.type === 'title') {
      if (value.input.length === 0) {
        return { type: 'simple', rules: [] }
      }
      return { type: 'simple', rules: [{ name: 'title', ...value }] }
    }
    if (rule.type === 'has_tag') {
      return {
        type: 'simple',
        rules: value.input.map((tag: TagOption) => ({
          ...value,
          name: 'has_tag',
          input: tag.value,
        })),
      }
    }
    if (rule.type === 'top_parent') {
      if (value.invert) {
        return {
          type: 'simple',
          rules: [{ ...value, name: 'is_child_item', invert: false }],
        }
      }
      return {
        type: 'simple',
        rules: [
          { ...value, name: 'has_multi_original' },
          { ...value, name: 'is_child_item', invert: true },
        ],
      }
    }
    if (rule.type === 'empty_release_date') {
      return { type: 'simple', rules: [{ ...value, name: 'empty_release_date' }] }
    }
    if (rule.type === 'tagname_contains') {
      return { type: 'simple', rules: [{ ...value, name: '__tagname_contains' }] }
    }
    if (rule.type === 'attribute_equal') {
      return { type: 'simple', rules: [{ ...value, name: 'attribute_equal' }] }
    }
    if (rule.type === 'attribute_exists') {
      if (value.input.trim() === '') {
        return { type: 'simple', rules: [] }
      }
      return { type: 'simple', rules: [{ ...value, name: 'attribute_exists' }] }
    }
    if (rule.type === 'child_count') {
      const count_value = parseChildCountValue(value.input.value)
      if (
        count_value === null ||
        !CHILD_COUNT_OPERATORS.includes(value.input.operator)
      ) {
        return { type: 'simple', rules: [] }
      }
      return {
        type: 'simple',
        rules: [{
          ...value,
          name: 'child_count',
          input: {
            operator: value.input.operator,
            value: count_value,
          },
        }],
      }
    }
    if (rule.type === 'attribute_object_match') {
      const attr_name = value.input.attr_name.trim()
      const match = parseAttributeMatcher(value.input.match)
      if (attr_name === '' || match === null) {
        return { type: 'simple', rules: [] }
      }
      return {
        type: 'simple',
        rules: [{
          ...value,
          name: 'attribute_object_match',
          input: { attr_name, match },
        }],
      }
    }
    if (rule.type === 'date_range') {
      if (value.input.start_date === '' && value.input.end_date === '') {
        return { type: 'simple', rules: [] }
      }
      return {
        type: 'simple',
        rules: [{
          ...value,
          name: 'date_range',
          input: {
            field: value.input.field,
            start_date: value.input.start_date === '' ? null : value.input.start_date,
            end_date: value.input.end_date === '' ? null : value.input.end_date,
          },
        }],
      }
    }

    return { type: 'simple', rules: [] }
  })

  return [
    {
      invert: false,
      logic: 'and',
      rules: middle
        .filter(rule => rule.type === 'simple')
        .map(rule => rule.rules)
        .flat(),
    },
    ...middle
      .filter(rule => rule.type === 'group')
      .map<FilterGroup>(rule => ({
        invert: false,
        logic: 'and',
        rules: rule.rules,
      })),
  ]
}
