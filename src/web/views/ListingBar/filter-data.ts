import type { TagOption } from '../sidebar'
import type { FilterGroup, FilterRule, FilterRuleLogic, ItemDateField } from '../../../server/core/ItemPool'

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
