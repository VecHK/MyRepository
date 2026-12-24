import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { ItemIndexedField } from '../../../shared/filter'
import { MenuPopup, useMenuTrigger } from '../../components/Menu'
import MenuSelect from '../../components/Menu/MenuSelect'
import { buildQueryViewExclusion } from '../RankQuery/query'
import { getListingPreference, saveListingPreference, type ListingData } from './listing-data'
import useFilterOption from './useFilterOption'
import './index.scss'

export function ListingOptionModal({
  children,
  renderModal,
  modalClassName,
  className = 'listing-option-filter',
  choices = false,
}: {
  children: ReactNode
  renderModal: () => ReactNode
  modalClassName?: string
  className?: string
  choices?: boolean
}) {
  const { anchor, trigger, close } = useMenuTrigger(choices)
  const role = choices ? 'menu' : 'dialog'
  return (
    <>
      <button type="button" className={`listing-option ${className}`}
        aria-haspopup={role} {...trigger}>{children}</button>
      <MenuPopup anchor={anchor} role={role} className={modalClassName} onClose={close}>
        {renderModal()}
      </MenuPopup>
    </>
  )
}

type OptionNodeID = string | number
export type OptionNode = Readonly<[OptionNodeID, ReactNode]>

export function optionNode(id: OptionNodeID, node: ReactNode): OptionNode {
  return [id, node] as const
}

export function ListingBar({ option_nodes }: { option_nodes: OptionNode[] }) {
  return (
    <div className="listing-bar">
      {option_nodes.map(([id, node]) => <Fragment key={id}>{node}</Fragment>)}
    </div>
  )
}

const sortOptions: { value: ItemIndexedField; label: string }[] = [
  { label: 'id', value: 'id' },
  { label: '发布时间', value: 'release_date' },
  { label: '更新时间', value: 'update_date' },
  { label: '创建时间', value: 'create_date' },
]

export function useListing(options: {
  persist_default?: boolean
  value?: ListingData
  onChange?(data: ListingData): void
} = {}) {
  const persist_default = options.persist_default ?? true
  const [local, setLocal] = useState(getListingPreference)
  const listing_data = options.value ?? local
  const apply_listing_data = options.onChange ?? setLocal
  const { desc, sort_by } = listing_data
  const sortLabel = sortOptions.find(option => option.value === sort_by)?.label ?? 'id'

  const { add_filter_node, server_filter_groups, filter_option_nodes } = useFilterOption({
    init_value_table: listing_data.value_table,
    init_client_filter_rules: listing_data.client_filter_rules,
    onChange: patch => apply_listing_data({ ...listing_data, ...patch }),
  })

  useEffect(() => {
    if (!persist_default) return
    const timer = setTimeout(() => saveListingPreference(listing_data), 100)
    return () => clearTimeout(timer)
  }, [listing_data, persist_default])

  const save_default_listing = useCallback(() => {
    saveListingPreference(listing_data)
  }, [listing_data])

  const filter_groups = useMemo(() => [
    ...server_filter_groups,
    buildQueryViewExclusion(),
  ], [server_filter_groups])

  const listing_sort_node = optionNode(
    'sort',
    <div className="listing-option-group">
      <button type="button" className="listing-option listing-option-tool"
        onClick={() => apply_listing_data({ ...listing_data, desc: !desc })}>
        {desc ? '倒序' : '正序'}
      </button>
      <span className="listing-option-divider" aria-hidden="true">|</span>
      <MenuSelect
        label={`按${sortLabel}排序`}
        triggerClass="listing-option listing-option-tool"
        value={sort_by}
        options={sortOptions}
        onChange={sort_by => apply_listing_data({ ...listing_data, sort_by })}
      >按{sortLabel}排序</MenuSelect>
    </div>,
  )
  const listing_bar = <ListingBar option_nodes={[listing_sort_node, ...filter_option_nodes, add_filter_node]} />

  return [{
    sort_by,
    desc,
    filter_groups,
    listing_data,
    apply_listing_data,
    save_default_listing,
  }, listing_bar] as const
}
