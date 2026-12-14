import type { Tag, TagID } from '../../../server/core/Tag'
import type { ChildCountOperator, FilterGroup, FilterRule, FilterRuleLogic, ItemDateField } from '../../../server/core/ItemPool'
import { ReactNode, useCallback, useMemo, useState } from 'react'
import { TagOption } from '../sidebar'
import { ListingOptionModal, OptionNode, optionNode } from '.'
import {
  CHILD_COUNT_OPERATORS,
  buildServerFilterGroups,
  parseAttributeMatcher,
  parseChildCountValue,
  type ClientFilterRule,
  type ClientFilterRuleType,
  type ClientFilterValue,
  type ClientFilterValueInput,
  type ClientFilterValues,
  getClientFilterValue,
  type ClientFilterValueTable,
  type DefineClientFilterRule,
  type DefineClientFilterValue,
} from './filter-data'

export type { ClientFilterRule, ClientFilterValueTable } from './filter-data'

export default function useFilterOption(init: {
  init_value_table: ClientFilterValueTable,
  init_client_filter_rules: ClientFilterRule[]
}) {
  const [ value_table, setValueTable ] = useState(init.init_value_table)
  const [ client_filter_rules, setClientFilterRules ] = useState(init.init_client_filter_rules)

  const applyFilterData = useCallback((
    next_value_table: ClientFilterValueTable,
    next_client_filter_rules: ClientFilterRule[],
  ) => {
    setValueTable(next_value_table)
    setClientFilterRules(next_client_filter_rules)
  }, [])

  const preset_filter_rules: Array<{
    text: string,
    init(): ClientFilterRule
  }> = [
    { text: '标题', init: () => ({
      id: Date.now(),
      type: 'title',
      init_value: {
        input: '',
        logic: 'and',
        invert: false,
      }
    }) },
    { text: '含有标签', init: () => ({
      id: Date.now(),
      type: 'has_tag',
      init_value: {
        input: [],
        logic: 'and',
        invert: false,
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
    { text: '是最上层项目', init: () => ({
      id: Date.now(),
      type: 'top_parent',
      init_value: {
        input: null,
        logic: 'and',
        invert: false,
      }
    }) },
    { text: '发布时间为空', init: () => ({
      id: Date.now(),
      type: 'empty_release_date',
      init_value: {
        input: null,
        logic: 'and',
        invert: false,
      }
    }) },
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
      text: '子item数量', init: () => ({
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
    }
  ]

  const server_filter_groups = useMemo<FilterGroup[]>(() => {
    return buildServerFilterGroups(value_table, client_filter_rules)
  }, [client_filter_rules, value_table])

  function updateValue<
    T extends ClientFilterRuleType,
    I extends ClientFilterValueInput<T>,
  >(
    rule: DefineClientFilterRule<T, I>,
    new_value: Partial<DefineClientFilterValue<I>>,
  ) {
    setValueTable({
      ...value_table,
      [rule.id]: {
        ...getClientFilterValue(value_table, rule),
        ...new_value as ClientFilterValues,
      }
    })
  }

  const removeClientRule = useCallback((id: number) => {
    setClientFilterRules(rules => rules.filter(rule => {
      return rule.id !== id
    }))
  }, [])

  const filter_option_nodes: OptionNode[] = client_filter_rules.map((rule, idx) => {
    if (rule.type === 'title') {
      const { input, invert } = getClientFilterValue(value_table, rule)
      return (
        optionNode(rule.id, (
          <ListingOptionModal
            children={`标题含有：${input}`}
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
      )
    } else if (rule.type === 'has_tag') {
      const { invert, input: selected_options } = getClientFilterValue(value_table, rule)
      return optionNode(rule.id, (
        <ListingOptionModal
          children={`🏷️ ${invert ? '不' : '包'}含标签：${selected_options.map(tag => tag.label).join('、')}`}
          renderModal={(setModal) => (
            <FilterRuleModal
              invert={invert}
              onClickRemove={() => {
                removeClientRule(rule.id)
                setModal({ open: false })
              }}
              onInvertChange={invert => updateValue(rule, { invert })}
              node={
                <TagFilterInput
                  selected_options={selected_options}
                  // selected_tagids={tags.map(tag => tag.id)}
                  onSelectedChange={(input) => {
                    updateValue(rule, { input })
                  }}
                />
              }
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
          children={`子item数量 ${input.operator} ${input.value || '...'}`}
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
      const parsed = parseAttributeMatcher(input.match)
      const invalid_attr_name = input.attr_name.trim() === ''
      const invalid_match = input.match.trim() !== '' && parsed === null
      return optionNode(rule.id, (
        <ListingOptionModal
          children={`属性对象匹配：${input.attr_name || '...'} ${input.match}`}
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
                    属性名
                    <TitleFilterInput
                      input={input.attr_name}
                      onInputChange={attr_name => {
                        updateValue(rule, {
                          input: { ...input, attr_name },
                        })
                      }}
                    />
                  </div>
                  <div>
                    匹配对象
                    <textarea
                      value={input.match}
                      placeholder={'{"foo": 9, "bar": "x", "flag": true, "baz": null}'}
                      onChange={event => {
                        updateValue(rule, {
                          input: {
                            ...input,
                            match: event.target.value,
                          },
                        })
                      }}
                    />
                  </div>
                  {invalid_attr_name && (
                    <div className="filter-rule-error">请输入属性名</div>
                  )}
                  {invalid_match && (
                    <div className="filter-rule-error">
                      请输入非空 JSON 对象；值只能是 string、number、boolean、null 或嵌套对象
                    </div>
                  )}
                  {input.match.trim() === '' && (
                    <div className="filter-rule-error">请输入匹配对象</div>
                  )}
                </div>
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
      return optionNode(rule.id, (
        <ListingOptionModal
          children={`${field_labels[input.field]}范围：${input.start_date || '...'} ~ ${input.end_date || '...'}`}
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
                    字段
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
                  </div>
                  <div>
                    start_date
                    <TitleFilterInput
                      input={input.start_date}
                      onInputChange={(start_date) => {
                        updateValue(rule, { input: { ...input, start_date } })
                      }}
                    />
                    {invalid_start && <div className="filter-rule-error">请输入 ISO JSON 时间</div>}
                  </div>
                  <div>
                    end_date
                    <TitleFilterInput
                      input={input.end_date}
                      onInputChange={(end_date) => {
                        updateValue(rule, { input: { ...input, end_date } })
                      }}
                    />
                    {invalid_end && <div className="filter-rule-error">请输入 ISO JSON 时间</div>}
                  </div>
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
          children={'🟰 属性键值相等'}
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
        500,
        <ListingOptionModal
          renderModal={() => (
            <>
              {preset_filter_rules.map(({text, init}) => {
                return (
                  <div key={`preset-rule-${text}`} onClick={() => {
                    const new_rule = init()
                    setClientFilterRules(rules => [...rules, new_rule])
                  }}>{ text }</div>
                )
              })}
            </>
          )}
        >➕添加筛选</ListingOptionModal>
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
    <div className="filter-rule-modal">
      <div className="filter-rule-modal-head">
        <label onClick={() => onInvertChange(!invert)}>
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

        <div onClick={onClickRemove}>🚮移除</div>
      </div>
      { node }
    </div>
  )
}

function TitleFilterInput({
  input,
  onInputChange
}: { input: string; onInputChange(v: string): void }) {
  return (
    <>
      <input value={input} onChange={(ev) => {
        onInputChange(ev.currentTarget.value)
      }} />
    </>
  )
}

import Select from 'react-select'
import { requestAction } from 'web/api/action'
import { Sequence } from 'vait/legacy'

const searching = Sequence()

function TagFilterInput({ selected_options, onSelectedChange }: {
  selected_options: TagOption[];
  onSelectedChange(selected_options: TagOption[]): void
}) {
  const [preset_tags, setPresetTags] = useState<Tag[]>([])
  const options = useMemo<TagOption[]>(() => {
    return preset_tags.map(tag => {
      return {
        value: tag.id,
        label: tag.name,
        color: '#36B37E',
        isDisabled: false,
      }
    })
  }, [preset_tags])

  console.log('selected_options', selected_options)

  return (
    <div className="tag-rule-row" style={{
      display: 'flex',
      width: '100%',
      alignItems: 'center',
      justifyContent: 'left',
    }}>
      <Select
        options={options}
        styles={{
          container: base => ({ ...base, flexGrow: 2 })
        }}
        value={selected_options}
        onChange={(new_selected) => {
          onSelectedChange([...new_selected])
        }}
        // styles={{
        //   multiValue: (base, option) => {
        //     const data = option.data
        //     // const a = option.selectOption
        //     // const val = option
        //     return {
        //       ...base,
        //       border: `2px dotted ${data.color}`,
        //     }
        //   },
        // }}
        onInputChange={(new_val, action_meta) => {
          console.log(new_val, action_meta)
          if (action_meta.action === 'input-change') {
            if (new_val.length === 0) {
              setPresetTags([])
            } else {
              searching(async () => {
                const tags = await requestAction('searchTag', new_val)
                console.log(tags)
                setPresetTags(tags)
              })
            }
          }
        }}
        isMulti
        name="colors"
        className="basic-multi-select"
        classNamePrefix="select"
      />
    </div>
  )
}
