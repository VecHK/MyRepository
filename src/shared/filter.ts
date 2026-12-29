import type { Attributes, AttributeValueType } from './attributes'
import { isAttributeName } from './attributes'
import type { ItemID, TagID } from './item'

export const ITEM_SORT_FIELDS = ['id', 'release_date', 'create_date', 'update_date'] as const
export type ItemIndexedField = typeof ITEM_SORT_FIELDS[number]
export type ItemDateField = Exclude<ItemIndexedField, 'id'>
export type ItemSortField = ItemIndexedField | { kind: 'attribute'; name: string }

export function isItemSortField(value: unknown): value is ItemSortField {
  if (typeof value === 'string') return ITEM_SORT_FIELDS.some(field => field === value)
  return typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length === 2
    && 'kind' in value && value.kind === 'attribute' && 'name' in value && isAttributeName(value.name)
}

export type FilterRuleLogic = Readonly<'and'> | Readonly<'or'>

type DefineFilterRule<R = FilterRuleName, I = never, Extra extends object = {}> = {
  name: R
  input: I
  logic: FilterRuleLogic
  use_regexp?: boolean
  invert?: boolean
} & Extra

type FilterRuleName = 'tag_contains' | 'has_tag' | 'search'

export const NUMBER_OPERATORS = ['=', '<', '<=', '>', '>='] as const
export type NumberOperator = typeof NUMBER_OPERATORS[number]
export type ChildCountOperator = NumberOperator

export type AttributeNumberInput = { name: string; operator: NumberOperator; value: number }
export type DateRange = { start_date: string | null; end_date: string | null }
export type AttributeDateInput = DateRange & { name: string }

export type ChildCountFilterInput = {
  operator: ChildCountOperator
  value: number
}

export type TagMatchCountMode = 'all' | 'none' | 'exactly_one' | 'any'

export type TagMatchCountFilterInput = {
  tags: TagID[]
  mode: TagMatchCountMode
}

export type AttributeObjectMatch = {
  [key: string]: string | number | boolean | null | AttributeObjectMatch
}

export type AttributeObjectMatchInput = {
  attr_name: string
  match: AttributeObjectMatch
}

export type FilterRule =
  DefineFilterRule<'title', string, { ignore_case?: boolean }> |
  DefineFilterRule<'full_text', string> |
  DefineFilterRule<'has_children', null> |
  DefineFilterRule<'is_child_item', null> |
  DefineFilterRule<'parent', null | ItemID> |
  DefineFilterRule<'has_tag', TagID> |
  DefineFilterRule<'empty_tag', null> |
  DefineFilterRule<'tag_match_count', TagMatchCountFilterInput> |
  DefineFilterRule<'empty_release_date', null> |
  DefineFilterRule<'kind_equal', string> |
  DefineFilterRule<'empty_attributes', null> |
  DefineFilterRule<'attribute_equal', { name: string, value: AttributeValueType }> |
  DefineFilterRule<'attribute_exists', string> |
  DefineFilterRule<'attribute_number_compare', AttributeNumberInput> |
  DefineFilterRule<'attribute_date_range', AttributeDateInput> |
  DefineFilterRule<'child_count', ChildCountFilterInput> |
  DefineFilterRule<'attribute_object_match', AttributeObjectMatchInput> |
  DefineFilterRule<'date_range', DateRange & { field: ItemDateField }> |
  DefineFilterRule<'__tagname_contains', string> |
  DefineFilterRule<'__tagname_equal', string>

export type FilterGroup = {
  logic: FilterRuleLogic
  invert: boolean
  rules: FilterRule[]
}

export type { Attributes }
