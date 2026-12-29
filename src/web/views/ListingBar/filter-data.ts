import type { TagOption } from '../sidebar'
import { isAttributeName, VIEWED_AT } from '../../../shared/attributes'
import { NUMBER_OPERATORS } from '../../../shared/filter'
import { parseFiniteNumber, type AttributeScalar } from './attribute-object-draft'
import type {
  AttributeObjectMatch,
  ChildCountOperator,
  FilterGroup,
  FilterRule,
  FilterRuleLogic,
  ItemDateField,
  NumberOperator,
  TagMatchCountMode,
} from '../../../shared/filter'

type DefineClientFilterValue<Input, Extra extends object = {}> = {
  invert: boolean
  logic: FilterRuleLogic
  input: Input
} & Extra

type DefineClientFilterRule<Type, Input, Extra extends object = {}> = {
  id: number
  type: Type
  init_value: DefineClientFilterValue<Input, Extra>
}

export const TAG_FILTER_QUANTIFIERS = ['every', 'any', 'none'] as const
export type TagFilterQuantifier = typeof TAG_FILTER_QUANTIFIERS[number]
export type TagFilterOperator =
  | 'is'
  | 'is_not'
  | 'is_empty'
  | 'is_not_empty'

export const TAG_FILTER_OPERATORS: ReadonlyArray<TagFilterOperator> = [
  'is',
  'is_not',
  'is_empty',
  'is_not_empty',
]

export const TAG_FILTER_MEANINGS = [
  'no_tags',
  'has_any_tag',
  'all_selected',
  'none_selected',
  'exactly_one_selected',
  'any_selected',
] as const
export type TagFilterMeaning = typeof TAG_FILTER_MEANINGS[number]
export const LEGACY_TAG_FILTER_MEANING = 'legacy_not_all' as const
export type TagFilterMeaningChoice =
  | TagFilterMeaning
  | typeof LEGACY_TAG_FILTER_MEANING
export const DEFAULT_TAG_FILTER_MEANING: TagFilterMeaning = 'all_selected'

type TagFilterExtras = {
  meaning?: TagFilterMeaning
  quantifier?: TagFilterQuantifier
  operator?: TagFilterOperator
}

export type RangeInput = { start_date: string; end_date: string }
export type AttributeComparison = {
  name: string
  target: AttributeScalar | ({ kind: 'time' } & RangeInput)
  operator: NumberOperator
}

type ComparisonInput = AttributeComparison | { name: string; value: string }

export function comparisonDraft(input: ComparisonInput): AttributeComparison {
  if ('target' in input) return input
  // Older saved queries stored equality values as literal strings.
  return { name: input.name, target: { kind: 'string', value: input.value }, operator: '=' }
}

export type ClientFilterRule =
  DefineClientFilterRule<'has_tag', TagOption[], TagFilterExtras> |
  DefineClientFilterRule<'title', string, { ignore_case?: boolean }> |
  DefineClientFilterRule<'full_text', string> |
  DefineClientFilterRule<'top_parent', null> |
  DefineClientFilterRule<'empty_release_date', null> |
  DefineClientFilterRule<'kind_equal', string> |
  DefineClientFilterRule<'empty_attributes', null> |
  DefineClientFilterRule<'tagname_contains', string> |
  DefineClientFilterRule<'attribute_equal', ComparisonInput> |
  DefineClientFilterRule<'attribute_compare', ComparisonInput> |
  DefineClientFilterRule<'attribute_exists', string> |
  DefineClientFilterRule<'child_count', {
    operator: ChildCountOperator,
    value: string,
  }> |
  DefineClientFilterRule<'attribute_object_match', {
    attr_name: string,
    match: string,
  }> |
  DefineClientFilterRule<'date_range', RangeInput & { field: ItemDateField | typeof VIEWED_AT }>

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
>(
  value_table: ClientFilterValueTable,
  rule: Extract<ClientFilterRule, { type: T }>,
): ClientFilterValue<T> {
  if (Reflect.has(value_table, rule.id)) {
    return value_table[rule.id] as ClientFilterValue<T>
  } else {
    return rule.init_value as ClientFilterValue<T>
  }
}

export type { DefineClientFilterRule, DefineClientFilterValue }

export const CHILD_COUNT_OPERATORS = NUMBER_OPERATORS

export type TagFilterSettings = {
  quantifier: TagFilterQuantifier
  operator: TagFilterOperator
}

export function isTagFilterQuantifier(
  value: unknown,
): value is TagFilterQuantifier {
  return (TAG_FILTER_QUANTIFIERS as ReadonlyArray<unknown>).includes(value)
}

export function isTagFilterOperator(
  value: unknown,
): value is TagFilterOperator {
  return (TAG_FILTER_OPERATORS as ReadonlyArray<unknown>).includes(value)
}

export function getTagFilterSettings(value: {
  quantifier?: TagFilterQuantifier
  operator?: TagFilterOperator
  logic: FilterRuleLogic
  invert: boolean
}): TagFilterSettings {
  if (
    isTagFilterQuantifier(value.quantifier) &&
    isTagFilterOperator(value.operator)
  ) {
    return {
      quantifier: value.quantifier,
      operator: value.operator,
    }
  }

  // 旧版 has_tag 只能通过 logic + invert 表达这些组合。
  if (value.logic === 'or') {
    return value.invert
      ? { quantifier: 'every', operator: 'is_not' }
      : { quantifier: 'any', operator: 'is' }
  }
  return value.invert
    ? { quantifier: 'none', operator: 'is' }
    : { quantifier: 'every', operator: 'is' }
}

export function isTagFilterMeaning(value: unknown): value is TagFilterMeaning {
  return (TAG_FILTER_MEANINGS as ReadonlyArray<unknown>).includes(value)
}

export function getTagFilterMeaning(value: {
  meaning?: unknown
  quantifier?: TagFilterQuantifier
  operator?: TagFilterOperator
  logic: FilterRuleLogic
  invert: boolean
}): TagFilterMeaningChoice {
  if (isTagFilterMeaning(value.meaning)) {
    return value.meaning
  }

  const { quantifier, operator } = getTagFilterSettings(value)
  if (operator === 'is_empty') {
    return 'no_tags'
  }
  if (operator === 'is_not_empty') {
    return 'has_any_tag'
  }
  if (quantifier === 'any') {
    return operator === 'is' ? 'any_selected' : 'none_selected'
  }
  if (quantifier === 'none') {
    return operator === 'is' ? 'none_selected' : 'any_selected'
  }
  return operator === 'is' ? 'all_selected' : LEGACY_TAG_FILTER_MEANING
}

export function getTagFilterMeaningLabel(
  meaning: TagFilterMeaningChoice,
  tags: readonly TagOption[],
): string {
  if (meaning === 'no_tags') {
    return '无标签'
  }
  if (meaning === 'has_any_tag') {
    return '含有任意标签'
  }
  if (meaning === LEGACY_TAG_FILTER_MEANING) {
    return '至少缺少一个所选标签（旧版）'
  }

  const names = tags.map(tag => tag.label).join('、')
  const tag_names = names === '' ? '所选标签' : names
  if (meaning === 'all_selected') {
    return `同时含有 ${tag_names}`
  }
  if (meaning === 'none_selected') {
    return `同时不含有 ${tag_names}`
  }
  if (meaning === 'exactly_one_selected') {
    return `${tag_names} 当中有且只有一个`
  }
  return `${tag_names} 当中任意一个`
}

function getTagMatchCountMode(
  meaning: TagFilterMeaning,
): TagMatchCountMode | null {
  if (meaning === 'all_selected') {
    return 'all'
  }
  if (meaning === 'none_selected') {
    return 'none'
  }
  if (meaning === 'exactly_one_selected') {
    return 'exactly_one'
  }
  if (meaning === 'any_selected') {
    return 'any'
  }
  return null
}

export function getTagFilterRuleShape(
  quantifier: TagFilterQuantifier,
  operator: Exclude<TagFilterOperator, 'is_empty' | 'is_not_empty'>,
): { logic: FilterRuleLogic; invert: boolean } {
  // 每个 has_tag 规则沿用同一个 logic/invert，组合出对应的集合语义。
  const negative = operator === 'is_not'
  if (quantifier === 'any') {
    return negative
      ? { logic: 'and', invert: true }
      : { logic: 'or', invert: false }
  }
  if (quantifier === 'none') {
    return negative
      ? { logic: 'or', invert: false }
      : { logic: 'and', invert: true }
  }
  return negative
    ? { logic: 'or', invert: true }
    : { logic: 'and', invert: false }
}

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

function attributeRules(value: ClientFilterValue<'attribute_compare'>): FilterRule[] {
  const { logic, invert } = value
  const { name, target, operator } = comparisonDraft(value.input)
  if (!isAttributeName(name)) return []
  if (target.kind === 'time') {
    return [{ name: 'attribute_date_range', logic, invert, input: {
      name, start_date: target.start_date || null, end_date: target.end_date || null,
    } }]
  }
  if (target.kind === 'number') {
    const number = parseFiniteNumber(target.value)
    if (number === null || !NUMBER_OPERATORS.includes(operator)) return []
    return [{ name: 'attribute_number_compare', logic, invert, input: { name, operator, value: number } }]
  }
  const expected = target.kind === 'null' ? null : target.value
  return [{ name: 'attribute_equal', logic, invert, input: { name, value: expected } }]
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
      return {
        type: 'simple',
        rules: [{ ...value, name: 'title', ignore_case: value.ignore_case !== false }],
      }
    }
    if (rule.type === 'full_text') {
      if (value.input.length === 0 || !value.input.trim()) {
        return { type: 'simple', rules: [] }
      }
      return { type: 'simple', rules: [{ ...value, name: 'full_text' }] }
    }
    if (rule.type === 'has_tag') {
      if (isTagFilterMeaning(value.meaning)) {
        const meaning = value.meaning
        if (meaning === 'no_tags' || meaning === 'has_any_tag') {
          return {
            type: 'simple',
            rules: [{
              name: 'empty_tag',
              input: null,
              logic: 'and',
              invert: meaning === 'has_any_tag',
            }],
          }
        }
        if (value.input.length === 0) {
          return { type: 'simple', rules: [] }
        }
        const tags = [...new Set<TagOption['value']>(
          value.input.map((tag: TagOption) => tag.value),
        )]
        const mode = getTagMatchCountMode(meaning)
        if (tags.length === 0 || mode === null) {
          return { type: 'simple', rules: [] }
        }
        return {
          type: 'simple',
          rules: [{
            name: 'tag_match_count',
            input: { tags, mode },
            logic: 'and',
            invert: false,
          }],
        }
      }

      const { quantifier, operator } = getTagFilterSettings(value)
      if (operator === 'is_empty' || operator === 'is_not_empty') {
        return {
          type: 'simple',
          rules: [{
            name: 'empty_tag',
            input: null,
            logic: 'and',
            invert: operator === 'is_not_empty',
          }],
        }
      }
      if (value.input.length === 0) {
        return { type: 'simple', rules: [] }
      }
      const shape = getTagFilterRuleShape(quantifier, operator)
      return {
        type: 'simple',
        rules: value.input.map((tag: TagOption) => ({
          name: 'has_tag',
          input: tag.value,
          ...shape,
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
          { ...value, name: 'has_children' },
          { ...value, name: 'is_child_item', invert: true },
        ],
      }
    }
    if (rule.type === 'empty_release_date') {
      return { type: 'simple', rules: [{ ...value, name: 'empty_release_date' }] }
    }
    if (rule.type === 'kind_equal') {
      const kind = value.input.trim()
      if (kind === '') {
        return { type: 'simple', rules: [] }
      }
      return {
        type: 'simple',
        rules: [{ ...value, name: 'kind_equal', input: kind }],
      }
    }
    if (rule.type === 'empty_attributes') {
      return { type: 'simple', rules: [{ ...value, name: 'empty_attributes' }] }
    }
    if (rule.type === 'tagname_contains') {
      return { type: 'simple', rules: [{ ...value, name: '__tagname_contains' }] }
    }
    if (rule.type === 'attribute_equal' || rule.type === 'attribute_compare') {
      return { type: 'simple', rules: attributeRules(value) }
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
      if (value.input.field === VIEWED_AT) {
        const { start_date, end_date } = value.input
        return { type: 'simple', rules: [{
          ...value, name: 'attribute_date_range',
          input: { name: VIEWED_AT, start_date: start_date || null, end_date: end_date || null },
        }] }
      }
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
