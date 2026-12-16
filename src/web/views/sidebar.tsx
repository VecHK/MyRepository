import { tagID } from 'server/core/Tag'
import type { Tag, TagID } from 'server/core/Tag'
import type { Item, ItemID } from '../../server/core/Item'
import { KeyboardEventHandler, ReactNode, useCallback, useEffect, useState } from 'react'
import { fileId2Url, requestAction } from 'web/api/action'
import Select, { components, type MultiValueProps } from 'react-select'
import { Sequence } from 'vait/legacy'
import useSWR from 'swr'
import {
  CONTENT_POLICY_LABELS,
  CONTENT_POLICY_VALUES,
  type ContentPolicy,
} from 'web/content-policy'
import { useBookCover } from './Library/shared/useBookCover'
import './sidebar.scss'
import pkg from '../../../package.json'

function SideBarLogo() {
  return <div className="sidebar-logo">MyRepository <span className="logo-version">v{pkg.version}</span></div>
}

export default function SideBarView(props: {
  selected_items: Item[]
  query_views?: ReactNode

  // items: Item[]
  onItemsUpdate(items: Item[]): void
  onSubmitTags(): void
  onDeleteTags(): void
  onUpdateTag(): void
  content_policy: ContentPolicy
  on_content_policy_change(policy: ContentPolicy): void
}) {
  return (
    <aside className="sidebar-view">
      <div className="sidebar-float">
        <SideBarLogo />
        {props.selected_items.length > 0 && (
          <MultiSelectSideBar
            selected_items={props.selected_items}
            onItemsUpdate={props.onItemsUpdate}
          />
        )}
        {props.query_views}
        <div className="sidebar-content-policy">
          <label>
            <span>内容策略：</span>
            <select
              value={props.content_policy}
              onChange={event => {
                const value = event.target.value
                if ((CONTENT_POLICY_VALUES as ReadonlyArray<string>).includes(value)) {
                  props.on_content_policy_change(value as ContentPolicy)
                }
              }}
            >
              {CONTENT_POLICY_VALUES.map(value => (
                <option key={value} value={value}>
                  {CONTENT_POLICY_LABELS[value]}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
    </aside>
  )
}

const searching = Sequence()

export type TagOption = Readonly< {
  value: TagID
  label: string
  color: string
  isCommon?: boolean
  isFixed?: boolean
  isDisabled?: boolean
}>

function SidebarMultiValue(props: MultiValueProps<TagOption, true>) {
  const data = props.data
  return (
    <components.MultiValue
      {...props}
      innerProps={{
        ...props.innerProps,
        className: [
          'select__multi-value',
          props.innerProps?.className,
          data.isCommon ? '' : 'sidebar-tag-multi-value--private',
        ].filter(Boolean).join(' '),
      }}
    />
  )
}

function tagIsCommon(tag_id: TagID, items: Item[]): boolean {
  return items.every(item => {
    return item.tags.includes(tag_id)
  })
}

function MultiSelectSideBar({ /*items, selected_id_list*/selected_items, onItemsUpdate }: {
  selected_items: Item[],
  onItemsUpdate(items: Item[]): void,
}) {
  const [selected_options, setSelectedOptions] = useState<TagOption[]>([])
  const [options, setOptions] = useState<TagOption[]>([])
  const [input_value, setInputValue] = useState('')
  const [sugest_options, setSugestOptions] = useState<TagOption[]>([])

  const refreshTag = useCallback(function refreshTag() {
    const will_request_tag_id = new Set<number>()
    // const selected_items = selected_id_list.map(item_id => {
    //   return items[
    //     items.map(item => item.id).indexOf(item_id)
    //   ]
    // })

    selected_items.forEach(item => {
      item.tags.forEach(tag_id => {
        will_request_tag_id.add(tag_id)
      })
    })

    const tag_id_list = [...will_request_tag_id]

    ;(async () => {
      const tags: Tag[] = []
      for (const tag_id of tag_id_list) {
        tags.push(
          await requestAction('getTag', { tag_id: tagID(tag_id) })
        )
      }

      const selected = tags.map(tag => {
        return {
          value: tag.id,
          label: tag.name,
          color: '#36B37E',
          isDisabled: false,
          isCommon: tagIsCommon(tag.id, selected_items),
        }
      })
      setSelectedOptions(() => selected)
      setOptions(() => selected)
      setSugestOptions(() => [])
      setInputValue('')
    })()
  }, [selected_items])

  useEffect(() => {
    refreshTag()
  }, [refreshTag])

  const handleKeyDown: KeyboardEventHandler = (event) => {
    if (input_value.length === 0) return
    else if (sugest_options.length) {
      return
    } else {
      switch (event.key) {
        case 'Enter':
        // case 'Tab':
          setInputValue('')
          requestAction('getTagIfNoexistsWillCreateIt', input_value).then((tag) => {
            console.log('getTagIfNoexistsWillCreateIt', tag.name)
            const new_opt = {
              value: tag.id,
              label: tag.name,
              color: '#36B37E',
              isDisabled: false,
              isCommon: true,
            }
            setOptions(opts => [...opts, new_opt])
            setSelectedOptions(opts => [...opts, new_opt])
          })
          event.preventDefault()
      }
    }
  }

  const has_selection = selected_items.length > 0

  return (
    <div className="selected-content">
      {has_selection && (
        <>
          <Select
            // defaultValue={selected_options}
            maxMenuHeight={400}
            value={selected_options}
            inputValue={input_value}
            onChange={(new_val, meta) => {
              console.log('onChange', meta)
              setInputValue('')
              if (meta.action === 'remove-value') {
                setOptions(opts => {
                  console.log(opts.filter(opt => {
                    return opt.value !== meta.removedValue.value
                  }).map(opt => opt.value))
                  return opts.filter(opt => {
                    return opt.value !== meta.removedValue.value
                  })
                })
                setSelectedOptions([
                  ...new_val
                ])
              } else {
                setSelectedOptions([
                  ...new_val
                ])
              }
            }}
            // onInputChange={(newValue) => setInputValue(newValue)}
            onKeyDown={handleKeyDown}
            components={{ MultiValue: SidebarMultiValue }}
            onInputChange={(new_val, action_meta) => {
              console.log(new_val, action_meta)
              if (action_meta.action === 'input-change') {
                setInputValue(new_val)
                if (new_val.length === 0) {
                  setSugestOptions([])
                } else {
                  searching(async () => {
                    const tags = await requestAction('searchTag', new_val)
                    console.log(tags)
                    setSugestOptions(() => {
                      return tags.map(tag => {
                        return {
                          value: tag.id,
                          label: tag.name,
                          color: '#36B37E',
                          isDisabled: false,
                          isCommon: true
                          // isFixed: true,
                        }
                      })
                      // return [{
                      //   value: 'blue',
                      //   label: 'Blue',
                      //   color: '#0052CC',
                      //   isDisabled: true
                      // }, ...value]
                    })
                  })
                }
              }
            }}
            isMulti
            isClearable = {true}
            name="colors"
            options={[...options, ...sugest_options]}
            className="sidebar-tag-select"
            classNamePrefix="select"
          />
          <button onClick={() => {
            // const selected_items = selected_items.map(item_id => {
            //   return items[
            //     items.map(item => item.id).indexOf(item_id)
            //   ]
            // })

            const common_tagid_list = selected_options.filter(opt => opt.isCommon).map(opt => opt.value)
            const no_common_tagid_list = selected_options.filter(opt => !opt.isCommon).map(opt => opt.value)

            const new_items = selected_items.map(item => {
              // const new_tags = union([...item.tags, ...common_tagid_list])
              // [...item.tags]

              const private_tagid_list = no_common_tagid_list.filter(nc_tag_id => {
                return item.tags.includes(nc_tag_id)
              })

              return {
                ...item,
                tags: [...new Set([
                  ...common_tagid_list,
                  ...private_tagid_list
                ])]
              }
            })

            onItemsUpdate(new_items)

            // console.warn('aaaaaaa', common_tagid_list, no_common_tagid_list)
            // console.warn('new_items', new_items)
          }}>apply</button>
        </>
      )}
      {has_selection && (
        <>
          <h3>parent:</h3>
          <div className="sidebar-parent-tags">{[...new Set(selected_items.map(item => item.parent))].map((parent_id) => {
            return parent_id ? <ParentItem key={`${parent_id}`} item_id={parent_id} /> : null
          })}</div>
        </>
      )}
    </div>
  )
}

function ParentItemTag({ tag_id }: { tag_id: TagID }) {
  const s = useSWR(`parent-item-tag-${tag_id}`, () => {
    return requestAction('getTag', { tag_id })
  })
  const tag = s.data
  if (!tag) {
    return <></>
  } else {
    return <span
      onClick={e => {

      }}
      className="sidebar-parent-tag"
    >{ tag.name }</span>
  }

  return <span ></span>
}

function SidebarParentCover({ item }: { item: Item }) {
  const { thumb, thumb_loaded, has_display_cover } = useBookCover(item)
  if (!has_display_cover) {
    return null
  }
  return (
    <img
      src={thumb}
      className="sidebar-parent-cover"
      alt={item.title}
      style={{ opacity: thumb_loaded ? 1 : 0 }}
    />
  )
}

function ParentItem({ item_id }, { item_id: ItemID }) {
  const s = useSWR(`parent-item-${item_id}`, () => {
    console.log('view parent item', { item_id })
    return requestAction('getItem', { item_id })
  })
  const item = s.data
  if (item) {
    return (
      <div>
        <h4>{item.title}</h4>
        <SidebarParentCover item={item} />
        {item.tags.map(tag_id => {
          return <ParentItemTag key={tag_id} tag_id={tag_id} />
        })}
      </div>
    )
  } else {
    return <>empty</>
  }
}
