import type { Attributes, AttributeValueType } from './attributes'
import type { ItemID, TagID } from './item'

export type ItemDateField = 'release_date' | 'create_date' | 'update_date'
export type ItemIndexedField = 'id' | ItemDateField

export type FilterRuleLogic = Readonly<'and'> | Readonly<'or'>

type DefineFilterRule<R = FilterRuleName, I = never> = {
  name: R
  input: I
  logic: FilterRuleLogic
  use_regexp?: boolean
  invert?: boolean
}

type FilterRuleName = 'tag_contains' | 'has_tag' | 'search'

export type ChildCountOperator = '<' | '<=' | '>' | '>=' | '='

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
  DefineFilterRule<'title', string> |
  DefineFilterRule<'full_text', string> |
  DefineFilterRule<'has_children', null> |
  DefineFilterRule<'is_child_item', null> |
  DefineFilterRule<'parent', null | ItemID> |
  DefineFilterRule<'has_tag', TagID> |
  DefineFilterRule<'empty_tag', null> |
  DefineFilterRule<'tag_match_count', TagMatchCountFilterInput> |
  DefineFilterRule<'empty_release_date', null> |
  DefineFilterRule<'attribute_equal', { name: string, value: AttributeValueType }> |
  DefineFilterRule<'attribute_exists', string> |
  DefineFilterRule<'child_count', ChildCountFilterInput> |
  DefineFilterRule<'attribute_object_match', AttributeObjectMatchInput> |
  DefineFilterRule<'date_range', {
    field: ItemDateField
    start_date: string | null
    end_date: string | null
  }> |
  DefineFilterRule<'__tagname_contains', string> |
  DefineFilterRule<'__tagname_equal', string>

export type FilterGroup = {
  logic: FilterRuleLogic
  invert: boolean
  rules: FilterRule[]
}

export type { Attributes }
