import type { ChildCountOperator, FilterGroup, FilterRule, FilterRuleLogic, ItemDateField } from '../../../shared/filter'
import { ReactNode, useCallback, useMemo, useState } from 'react'
import { ListingOptionModal, OptionNode, optionNode } from './index'
import AttributeObjectFilterEditor, {
  describeAttributeObjectFilter,
} from './AttributeObjectFilterEditor'
import { dateTimeLocalToIso, isoToDateTimeLocal } from './date-time-local'
import TagFilterEditor, { describeTagFilter } from './TagFilterEditor'
import {
  CHILD_COUNT_OPERATORS,
  DEFAULT_TAG_FILTER_MEANING,
  buildServerFilterGroups,
  parseChildCountValue,
  type ClientFilterRule,
  type ClientFilterRuleType,
  type ClientFilterValue,
  type ClientFilterValues,
  getClientFilterValue,
  type ClientFilterValueTable,
} from './filter-data'

export type { ClientFilterRule, ClientFilterValueTable } from './filter-data'

const ADD_FILTER_NODE_ID = 500

export default function useFilterOption(init: {
  init_value_table: ClientFilterValueTable,
  init_client_filter_rules: ClientFilterRule[]
  onChange?(patch: { value_table?: ClientFilterValueTable; client_filter_rules?: ClientFilterRule[] }): void
}) {
  const [localValues, setLocalValues] = useState(init.init_value_table)
  const [localRules, setLocalRules] = useState(init.init_client_filter_rules)
  const value_table = init.onChange ? init.init_value_table : localValues
  const client_filter_rules = init.onChange ? init.init_client_filter_rules : localRules
  function setValueTable(values: ClientFilterValueTable) {
    if (init.onChange) init.onChange({ value_table: values })
    else setLocalValues(values)
  }
  function setClientFilterRules(update: React.SetStateAction<ClientFilterRule[]>) {
    if (!init.onChange) return setLocalRules(update)
    init.onChange({ client_filter_rules: typeof update === 'function' ? update(client_filter_rules) : update })
  }

  const applyFilterData = useCallback((
    next_value_table: ClientFilterValueTable,
    next_client_filter_rules: ClientFilterRule[],
  ) => {
    setLocalValues(next_value_table)
    setLocalRules(next_client_filter_rules)
  }, [])

  const preset_filter_rules: Array<{
    text: string,
    init(): ClientFilterRule
  }> = [
    { text: '全文搜索', init: () => ({
      id: Date.now(),
      type: 'full_text',
      init_value: { input: '', logic: 'and', invert: false },
    }) },
    { text: '标题', init: () => ({
      id: Date.now(),
      type: 'title',
      init_value: {
        input: '',
        logic: 'and',
        invert: false,
      }
    }) },
    { text: '标签', init: () => ({
      id: Date.now(),
      type: 'has_tag',
      init_value: {
        input: [],
        logic: 'and',
        invert: false,
        meaning: DEFAULT_TAG_FILTER_MEANING,
      }
    }) },
    { text: '标签名匹配', init: () => ({
      id: Date.now(),
      type: 'tagname_contains',
      init_value: {
        input: '',
        logic: 'and',
        invert: false,
      }
    }) },
    {
      text: '属性存在', init: () => ({
        id: Date.now(),
        type: 'attribute_exists',
        init_value: {
          input: '',
          logic: 'and',
          invert: false,
        }
      })
    },
    {
      text: '属性键值相等', init: () => ({
        id: Date.now(),
        type: 'attribute_equal',
        init_value: {
          input: {
            name: '',
            value: '',
          },
          logic: 'and',
          invert: false
        }
      })
    },
    {
      text: '属性对象匹配', init: () => ({
        id: Date.now(),
        type: 'attribute_object_match',
        init_value: {
          input: {
            attr_name: '',
            match: '',
          },
          logic: 'and',
          invert: false,
        }
      })
    },
    {
      text: '时间范围', init: () => ({
        id: Date.now(),
        type: 'date_range',
        init_value: {
          input: {
            field: 'update_date',
            start_date: '',
            end_date: '',
          },
          logic: 'and',
          invert: false,
        }
      })
    },
    { text: '发布时间为空', init: () => ({
      id: Date.now(),
      type: 'empty_release_date',
      init_value: {
        input: null,
        logic: 'and',
        invert: false,
      }
    }) },
    { text: '是最上层项目', init: () => ({
      id: Date.now(),
      type: 'top_parent',
      init_value: {
        input: null,
        logic: 'and',
        invert: false,
      }
    }) },
    {
      text: '子Item数量', init: () => ({
        id: Date.now(),
        type: 'child_count',
        init_value: {
          input: {
            operator: '=',
            value: '',
          },
          logic: 'and',
          invert: false,
        }
      })
    },
  ]

  const server_filter_groups = useMemo<FilterGroup[]>(() => {
    return buildServerFilterGroups(value_table, client_filter_rules)
  }, [client_filter_rules, value_table])

  function updateValue<
    T extends ClientFilterRuleType,
  >(
    rule: Extract<ClientFilterRule, { type: T }>,
    new_value: Partial<ClientFilterValue<T>>,
  ) {
    const current = getClientFilterValue(value_table, rule) as ClientFilterValues
    setValueTable({
      ...value_table,
      [rule.id]: {
        ...current,
        ...new_value as unknown as ClientFilterValues,
      }
    })
  }

  function removeClientRule(id: number) {
    setClientFilterRules(rules => rules.filter(rule => {
      return rule.id !== id
    }))
  }

  const filter_option_nodes: OptionNode[] = client_filter_rules.map((rule, idx) => {
    if (rule.type === 'title' || rule.type === 'full_text') {
      const { input, invert } = getClientFilterValue(value_table, rule)
      const label = rule.type === 'full_text' ? '全文' : '标题'
      return (
        optionNode(rule.id, (
          <ListingOptionModal
            children={`${label}${invert ? '不' : ''}含有：${input}`}
            renderModal={(setModal) => (
              <FilterRuleModal
                invert={invert}
                onClickRemove={() => {
                  removeClientRule(rule.id)
                  setModal({ open: false })
                }}
                onInvertChange={invert => updateValue(rule, { invert })}
                node={
                  <TitleFilterInput
                    placeholder={rule.type === 'full_text' ? '标题或正文，空格分隔关键词' : undefined}
                    input={input}
                    onInputChange={(input) => {
                      updateValue(rule, { input })
                    }}
                  />
                }
              />
            )}
          />
        ))
      )
    } else if (rule.type === 'has_tag') {
      const value = getClientFilterValue(value_table, rule)
      return optionNode(rule.id, (
        <ListingOptionModal
          modalClassName="tag-filter-popup"
          children={describeTagFilter(value)}
          renderModal={(setModal) => (
            <TagFilterEditor
              value={value}
              onChange={new_value => updateValue(rule, new_value)}
              onClickRemove={() => {
                removeClientRule(rule.id)
                setModal({ open: false })
              }}
            />
          )}
        />
      ))
    } else if (rule.type === 'top_parent') {
      const { invert, input: selected_options } = getClientFilterValue(value_table, rule)
      return optionNode(rule.id, (
        <ListingOptionModal
          children={`${invert ? '不是' : '是'}最上层项目`}
          renderModal={(setModal) => (
            <FilterRuleModal
              invert={invert}
              onClickRemove={() => {
                removeClientRule(rule.id)
                setModal({ open: false })
              }}
              onInvertChange={invert => updateValue(rule, { invert })}
              node={
                <>筛选出“既有子项目，又没有父项目”的项目</>
              }
            />
          )}
        />
      ))
    } else if (rule.type === 'empty_release_date') {
      const { invert } = getClientFilterValue(value_table, rule)
      return optionNode(rule.id, (
        <ListingOptionModal
          children={`发布时间${invert ? '不为空' : '为空'}`}
          renderModal={(setModal) => (
            <FilterRuleModal
              invert={invert}
              onClickRemove={() => {
                removeClientRule(rule.id)
                setModal({ open: false })
              }}
              onInvertChange={invert => updateValue(rule, { invert })}
              node={
                <>筛选未设置发布时间(release_date字段)的项目</>
              }
            />
          )}
        />
      ))
    } else if (rule.type === 'tagname_contains') {
      const { input, invert } = getClientFilterValue(value_table, rule)
      return optionNode(rule.id, (
        <ListingOptionModal
          children={`标签名${invert ? '不' : ''}含有：${input}`}
          renderModal={(setModal) => (
            <FilterRuleModal
              invert={invert}
              onClickRemove={() => {
                removeClientRule(rule.id)
                setModal({ open: false })
              }}
              onInvertChange={invert => updateValue(rule, { invert })}
              node={
                <TitleFilterInput
                  input={input}
                  onInputChange={(input) => {
                    updateValue(rule, { input })
                  }}
                />
              }
            />
          )}
        />
      ))
    } else if (rule.type === 'attribute_exists') {
      const { input, invert } = getClientFilterValue(value_table, rule)
      return optionNode(rule.id, (
        <ListingOptionModal
          children={`属性${invert ? '不' : ''}存在：${input}`}
          renderModal={(setModal) => (
            <FilterRuleModal
              invert={invert}
              onClickRemove={() => {
                removeClientRule(rule.id)
                setModal({ open: false })
              }}
              onInvertChange={invert => updateValue(rule, { invert })}
              node={
                <div>
                  属性名
                  <TitleFilterInput
                    input={input}
                    onInputChange={(input) => {
                      updateValue(rule, { input })
                    }}
                  />
                </div>
              }
            />
          )}
        />
      ))
    } else if (rule.type === 'child_count') {
      const { input, invert } = getClientFilterValue(value_table, rule)
      const invalid_value = parseChildCountValue(input.value) === null
      return optionNode(rule.id, (
        <ListingOptionModal
          children={`子Item数量${invert ? '不' : ''}满足 ${input.operator} ${input.value || '...'}`}
          renderModal={(setModal) => (
            <FilterRuleModal
              invert={invert}
              onClickRemove={() => {
                removeClientRule(rule.id)
                setModal({ open: false })
              }}
              onInvertChange={invert => updateValue(rule, { invert })}
              node={
                <div>
                  <div>
                    算符
                    <select
                      value={input.operator}
                      onChange={event => {
                        updateValue(rule, {
                          input: {
                            ...input,
                            operator: event.target.value as ChildCountOperator,
                          },
                        })
                      }}
                    >
                      {CHILD_COUNT_OPERATORS.map(operator => (
                        <option key={operator} value={operator}>{operator}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    数量
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={input.value}
                      onChange={event => {
                        updateValue(rule, {
                          input: {
                            ...input,
                            value: event.target.value,
                          },
                        })
                      }}
                    />
                  </div>
                  {invalid_value && (
                    <div className="filter-rule-error">请输入非负数字</div>
                  )}
                </div>
              }
            />
          )}
        />
      ))
    } else if (rule.type === 'attribute_object_match') {
      const { input, invert } = getClientFilterValue(value_table, rule)
      return optionNode(rule.id, (
        <ListingOptionModal
          modalClassName="attribute-object-popup"
          children={describeAttributeObjectFilter(input, invert)}
          renderModal={(setModal) => (
            <FilterRuleModal
              invert={invert}
              onClickRemove={() => {
                removeClientRule(rule.id)
                setModal({ open: false })
              }}
              onInvertChange={invert => updateValue(rule, { invert })}
              node={
                <AttributeObjectFilterEditor
                  attr_name={input.attr_name}
                  match={input.match}
                  onChange={patch => updateValue(rule, {
                    input: { ...input, ...patch },
                  })}
                />
              }
            />
          )}
        />
      ))
    } else if (rule.type === 'date_range') {
      const { input, invert } = getClientFilterValue(value_table, rule)
      const field_labels: Record<ItemDateField, string> = {
        release_date: '发布时间',
        create_date: '创建时间',
        update_date: '更新时间',
      }
      const invalid_start = input.start_date !== '' && Number.isNaN(Date.parse(input.start_date))
      const invalid_end = input.end_date !== '' && Number.isNaN(Date.parse(input.end_date))
      const start_label = isoToDateTimeLocal(input.start_date) || '...'
      const end_label = isoToDateTimeLocal(input.end_date) || '...'
      return optionNode(rule.id, (
        <ListingOptionModal
          children={`${invert ? '不在' : '在'}${field_labels[input.field]}范围内：${start_label} ~ ${end_label}`}
          renderModal={(setModal) => (
            <FilterRuleModal
              invert={invert}
              onClickRemove={() => {
                removeClientRule(rule.id)
                setModal({ open: false })
              }}
              onInvertChange={invert => updateValue(rule, { invert })}
              node={
                <div>
                  <label className="filter-rule-field">
                    <span>字段</span>
                    <select
                      value={input.field}
                      onChange={event => {
                        updateValue(rule, {
                          input: {
                            ...input,
                            field: event.target.value as ItemDateField,
                          },
                        })
                      }}
                    >
                      {Object.entries(field_labels).map(([value, label]) => (
                        <option key={value} value={value}>{label}</option>
                      ))}
                    </select>
                  </label>
                  <label className="filter-rule-field">
                    <span>开始时间</span>
                    <input
                      type="datetime-local"
                      value={isoToDateTimeLocal(input.start_date)}
                      onChange={event => {
                        updateValue(rule, {
                          input: {
                            ...input,
                            start_date: dateTimeLocalToIso(event.currentTarget.value),
                          },
                        })
                      }}
                    />
                    {invalid_start && (
                      <span className="filter-rule-error">时间格式无效</span>
                    )}
                  </label>
                  <label className="filter-rule-field">
                    <span>结束时间</span>
                    <input
                      type="datetime-local"
                      value={isoToDateTimeLocal(input.end_date)}
                      onChange={event => {
                        updateValue(rule, {
                          input: {
                            ...input,
                            end_date: dateTimeLocalToIso(event.currentTarget.value),
                          },
                        })
                      }}
                    />
                    {invalid_end && (
                      <span className="filter-rule-error">时间格式无效</span>
                    )}
                  </label>
                </div>
              }
            />
          )}
        />
      ))
    } else if (rule.type === 'attribute_equal') {
      const { input, invert } = getClientFilterValue(value_table, rule)
      return optionNode(rule.id, (
        <ListingOptionModal
          children={`属性键值${invert ? '不' : ''}相等`}
          renderModal={(setModal) => (
            <FilterRuleModal
              invert={invert}
              onClickRemove={() => {
                removeClientRule(rule.id)
                setModal({ open: false })
              }}
              onInvertChange={invert => updateValue(rule, { invert })}
              node={
                <>
                  <div>
                    键名
                    <TitleFilterInput
                      input={input.name}
                      onInputChange={(name) => {
                        updateValue(rule, { input: {
                          ...input,
                          name
                        } })
                      }}
                    />
                  </div>
                  <div>
                    键值
                    <TitleFilterInput
                      input={String(input.value)}
                      onInputChange={(value) => {
                        updateValue(rule, { input: {
                          ...input,
                          value
                        } })
                      }}
                    />
                  </div>
                </>
              }
            />
          )}
        />
      ))
    } else {
      return optionNode(`unsupported-${idx}`, (
        <ListingOptionModal children={'unsuport rule.type'} renderModal={() => undefined}></ListingOptionModal>
      ))
    }
  })

  return {
    filter_option_nodes,
    add_filter_node: (
      optionNode(
        ADD_FILTER_NODE_ID,
        <ListingOptionModal
          className="listing-option-add"
          renderModal={setModal => (
            <div className="filter-preset-menu" role="menu">
              {preset_filter_rules.map(({text, init}) => {
                return (
                  <button
                    key={`preset-rule-${text}`}
                    type="button"
                    role="menuitem"
                    className="float-modal-select-item"
                    onClick={() => {
                      const new_rule = init()
                      setClientFilterRules(rules => [...rules, new_rule])
                      setModal({ open: false })
                    }}
                  >{ text }</button>
                )
              })}
            </div>
          )}
        >+ 添加筛选</ListingOptionModal>
      )
    ),
    server_filter_groups,
    client_filter_rules,
    value_table,
    apply_filter_data: applyFilterData,
  }
}

function FilterRuleModal({ invert, onInvertChange, onClickRemove, node }: {
  invert: boolean
  onInvertChange(v: boolean): void
  onClickRemove(): void
  node: ReactNode
}) {
  return (
    <div
      className="filter-rule-modal"
      onClick={event => event.stopPropagation()}
    >
      <div className="filter-rule-modal-head">
        <label className="filter-rule-invert">
          <input
            type="checkbox"
            checked={invert}
            value={invert ? 'on' : 'off'}
            onChange={() => {
              onInvertChange(!invert)
            }}
          />
          反转
        </label>

        <button
          type="button"
          className="filter-rule-remove"
          aria-label="移除筛选"
          onClick={onClickRemove}
        >移除</button>
      </div>
      <div className="filter-rule-modal-fields">{ node }</div>
    </div>
  )
}

function TitleFilterInput({
  input,
  placeholder,
  onInputChange
}: { input: string; placeholder?: string; onInputChange(v: string): void }) {
  return (
    <input value={input} placeholder={placeholder} aria-label={placeholder}
      onChange={event => onInputChange(event.currentTarget.value)} />
  )
}
