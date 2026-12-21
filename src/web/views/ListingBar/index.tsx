import React, { ReactNode, RefObject, forwardRef, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import './index.scss'
import type { ItemIndexedField } from '../../../shared/filter'
import useFilterOption from './useFilterOption'
import { Signal } from 'vait'
import {
  getListingPreference,
  saveListingPreference,
  type ListingData,
} from './listing-data'
import { QUERY_VIEW_TAG_NAME } from '../QueryViews/query-view-data'
import { IMPORT_OPTIONS_TAG_NAME } from '../Import/import-option-data'
import { isMenuDragGesture, MENU_PRESS_DRAG_MOVE_PX } from '../../utils/menu-press'

const VIEWPORT_MARGIN_PX = 8
const SORT_OPTION_NODE_ID = 2

type ListingOptionProps = {
  ref?: RefObject<HTMLDivElement>,
  children: ReactNode;
  className?: string;
  onClick: React.DOMAttributes<HTMLDivElement>['onClick']
  onPointerDown?: React.DOMAttributes<HTMLDivElement>['onPointerDown']
}

const ListingOption = forwardRef<HTMLDivElement, ListingOptionProps>
(({ onClick, onPointerDown, children, className = 'listing-option-filter' }, ref) => {
  return (
    <div
      ref={ref}
      className={['listing-option', className].filter(Boolean).join(' ')}
      onClick={onClick}
      onPointerDown={onPointerDown}
    >{ children }</div>
  )
})

type FloatModalProps = {
  open: boolean,
  x: number,
  y: number,
  children: ReactNode
  className?: string
  elementRef?: RefObject<HTMLDivElement>
  onClickOutter(): void
}
const click_another_area = Signal()
function FloatModal({ open, onClickOutter, x, y, children, className, elementRef }: FloatModalProps) {
  useEffect(() => {
    if (open) {
      const handler = (ev: MouseEvent) => {
        console.log('click outter')
        click_another_area.trigger()
      }
      window.addEventListener('click', handler)
      return () => window.removeEventListener('click', handler)
    }
  }, [onClickOutter, open])

  useEffect(() => {
    if (open) {
      click_another_area.receive(onClickOutter)
      return () => click_another_area.cancelReceive(onClickOutter)
    }
  }, [onClickOutter, open])

  return (
    <div
      ref={elementRef}
      className={['float-modal', className].filter(Boolean).join(' ')}
      style={{
        display: open ? 'block' : 'none',
        left: `${x}px`,
        top: `${y}px`
      }}
    >{children}</div>
  )
}

type ModalInfo = Omit<FloatModalProps, 'children' | 'onClickOutter'>
export function ListingOptionModal({
  children,
  renderModal,
  modalClassName,
  className = 'listing-option-filter',
}: {
  children: ReactNode
  renderModal: (refreshModalInfo: (s: Partial<ModalInfo>) => void) => ReactNode
  modalClassName?: string
  className?: string
}) {
  const el_ref = useRef<HTMLDivElement>(null)
  const modal_ref = useRef<HTMLDivElement>(null)
  const opened_by_pointer_ref = useRef(false)
  const pointer_was_open_ref = useRef(false)
  const pressed_item_ref = useRef<HTMLElement | null>(null)
  const pointer_start_ref = useRef<{
    x: number
    y: number
    started_at: number
  } | null>(null)
  const pointer_moved_ref = useRef(false)
  const [modal_info, setModalInfo] = useState<ModalInfo>({
    open: false, x: 0, y: 0,
  })
  const refreshModalInfo = (new_info: Partial<ModalInfo>) => {
    setModalInfo((prev) => ({
      ...prev,
      ...new_info,
    }))
  }

  useLayoutEffect(() => {
    if (!modal_info.open) {
      return
    }
    const modal = modal_ref.current
    if (modal === null) {
      return
    }
    const overflow = modal.getBoundingClientRect().right - (window.innerWidth - VIEWPORT_MARGIN_PX)
    if (overflow > 0) {
      setModalInfo(prev => ({
        ...prev,
        x: Math.max(VIEWPORT_MARGIN_PX, prev.x - overflow),
      }))
    }
  }, [modal_info.open, modal_info.x])

  useEffect(() => {
    if (!modal_info.open) {
      return
    }
    function find_select_item(target: EventTarget | null): HTMLElement | null {
      if (!(target instanceof Element)) {
        return null
      }
      const item = target.closest<HTMLElement>('.float-modal-select-item')
      return item !== null && modal_ref.current?.contains(item) ? item : null
    }
    function on_pointer_down(event: PointerEvent) {
      if (event.button === 0) {
        pointer_was_open_ref.current = true
        pointer_start_ref.current = {
          x: event.clientX,
          y: event.clientY,
          started_at: Date.now(),
        }
        pointer_moved_ref.current = false
        pressed_item_ref.current = find_select_item(event.target)
      }
    }
    function on_pointer_up(event: PointerEvent) {
      if (event.button !== 0) {
        return
      }
      const target = find_select_item(event.target)
      if (target === null) {
        const start = pointer_start_ref.current
        const drag = start !== null && isMenuDragGesture(
          start.started_at,
          pointer_moved_ref.current,
        )
        if (
          modal_ref.current?.querySelector('.float-modal-select-item') !== null
          && (pointer_was_open_ref.current || drag)
        ) {
          opened_by_pointer_ref.current = true
          setModalInfo(prev => ({ ...prev, open: false }))
        }
        pressed_item_ref.current = null
        pointer_start_ref.current = null
        pointer_moved_ref.current = false
        return
      }
      const pressed_item = pressed_item_ref.current
      pressed_item_ref.current = null
      pointer_start_ref.current = null
      pointer_moved_ref.current = false
      if (pressed_item === target) {
        return
      }
      target.click()
    }
    function on_pointer_move(event: PointerEvent) {
      const start = pointer_start_ref.current
      if (
        start !== null
        && Math.hypot(event.clientX - start.x, event.clientY - start.y) > MENU_PRESS_DRAG_MOVE_PX
      ) {
        pointer_moved_ref.current = true
      }
    }
    window.addEventListener('pointerdown', on_pointer_down, true)
    window.addEventListener('pointerup', on_pointer_up, true)
    window.addEventListener('pointermove', on_pointer_move, true)
    return () => {
      window.removeEventListener('pointerdown', on_pointer_down, true)
      window.removeEventListener('pointerup', on_pointer_up, true)
      window.removeEventListener('pointermove', on_pointer_move, true)
    }
  }, [modal_info.open])

  function open_modal() {
    const el = el_ref.current
    if (el === null) {
      return
    }
    click_another_area.trigger()
    const rect = el.getBoundingClientRect()
    setModalInfo((prev) => ({
      ...prev,
      open: true,
      x: rect.x,
      y: rect.y + rect.height,
    }))
  }

  return (
    <>
      <ListingOption
        ref={el_ref}
        className={[className, modal_info.open ? 'is-open' : ''].filter(Boolean).join(' ')}
        onPointerDown={(event) => {
          if (event.button !== 0) {
            return
          }
          pointer_was_open_ref.current = modal_info.open
          pressed_item_ref.current = null
          pointer_start_ref.current = {
            x: event.clientX,
            y: event.clientY,
            started_at: Date.now(),
          }
          pointer_moved_ref.current = false
          opened_by_pointer_ref.current = true
          if (!modal_info.open) {
            open_modal()
          }
        }}
        onClick={(ev) => {
          const el = el_ref.current
          console.log('ListingOptionModal onClick', el)
          if (el) {
            ev.stopPropagation()
            ev.preventDefault()
            if (ev.detail === 0) {
              opened_by_pointer_ref.current = false
            } else {
              if (opened_by_pointer_ref.current) {
                opened_by_pointer_ref.current = false
                return
              }
            }
            if (!modal_info.open) {
              open_modal()
            }
          }
        }}
      >
        {children}
      </ListingOption>
      {createPortal(
        <FloatModal
          {...modal_info}
          className={modalClassName}
          elementRef={modal_ref}
          onClickOutter={() => refreshModalInfo({ open: false })}
        >
          {renderModal(refreshModalInfo)}
        </FloatModal>,
        document.body,
      )}
    </>
  )
}

type OptionNodeID = string | number
export type OptionNode = Readonly<[OptionNodeID, ReactNode]>

export function optionNode(id: OptionNodeID, node: ReactNode): OptionNode {
  return [ id, node ] as const
}

export function ListingBar({
  option_nodes
}: {
  option_nodes: OptionNode[]
}) {
  return (
    <div className="listing-bar">
      {
        option_nodes.map(([id, option_node], idx) => (
          <React.Fragment key={idx}>{option_node}</React.Fragment>
        ))
      }
    </div>
  )
}

const __preset_sort_list: Array<{ text: string; sort: ItemIndexedField }> = [
  { text: 'id', sort: 'id' },
  { text: '发布时间', sort: 'release_date' },
  { text: '更新时间', sort: 'update_date' },
  { text: '创建时间', sort: 'create_date' },
]

function useSotyBy(init_sory_by: ItemIndexedField) {
  const [sort_by, setSortBy] = useState<ItemIndexedField>(init_sory_by)
  const current_selected = useMemo(() => {
    return __preset_sort_list.find(({ sort }) => {
      return sort_by === sort
    }) || { text: 'id', sort: 'id' }
  }, [sort_by])

  return [
    sort_by,
    setSortBy,
    optionNode(
      1,
      <ListingOptionModal
        className="listing-option-tool"
        renderModal={(setModal) => (
          <>
            {__preset_sort_list.map(({ text, sort }) => {
              return (
                <div
                  key={sort}
                  className="float-modal-select-item"
                  onClick={ev => {
                    ev.stopPropagation()
                    ev.preventDefault()
                    setSortBy(sort)
                    setModal({ open: false })
                  }}
                >{text}</div>
              )
            })}
          </>
        )}
        >按{current_selected.text}排序</ListingOptionModal>
    )
  ] as const
}

function useDesc(init_desc: boolean) {
  const [desc, setDesc] = useState(init_desc)

  return [
    desc,
    setDesc,
    optionNode(
      SORT_OPTION_NODE_ID,
      <ListingOption
        className="listing-option-tool"
        onClick={() => setDesc(!desc)}
      >
        { desc ? '倒序': '正序' }
      </ListingOption>,
    )
  ] as const
}

function useListingPreference() {
  return useMemo(getListingPreference, [])
}

export function useListing(options: {
  persist_default?: boolean
} = {}) {
  const init_listing_data = useListingPreference()
  const persist_default = options.persist_default ?? true

  const [desc, setDesc, desc_option_node] = useDesc(init_listing_data.desc)
  const [sort_by, setSortBy, sort_option_node] = useSotyBy(init_listing_data.sort_by)

  const {
    add_filter_node,
    server_filter_groups,
    filter_option_nodes,
    value_table,
    client_filter_rules,
    apply_filter_data,
  } = useFilterOption({
    init_value_table: init_listing_data.value_table,
    init_client_filter_rules: init_listing_data.client_filter_rules,
  })

  const listing_data = useMemo<ListingData>(() => ({
    desc,
    sort_by,
    value_table,
    client_filter_rules,
  }), [client_filter_rules, desc, sort_by, value_table])

  useEffect(() => {
    if (!persist_default) {
      return
    }
    const cancel_handler = setTimeout(() => {
      saveListingPreference(listing_data)
    }, 100)
    return () => clearTimeout(cancel_handler)
  }, [listing_data, persist_default])

  const apply_listing_data = useCallback((data: ListingData) => {
    setDesc(data.desc)
    setSortBy(data.sort_by)
    apply_filter_data(data.value_table, data.client_filter_rules)
  }, [apply_filter_data])

  const save_default_listing = useCallback(() => {
    saveListingPreference(listing_data)
  }, [listing_data])

  const filter_groups = useMemo(() => [
    ...server_filter_groups,
    {
      invert: false,
      logic: 'and' as const,
      rules: [{
        input: QUERY_VIEW_TAG_NAME,
        logic: 'and' as const,
        invert: true,
        name: '__tagname_contains' as const,
      }, {
        input: IMPORT_OPTIONS_TAG_NAME,
        logic: 'and' as const,
        invert: true,
        name: '__tagname_contains' as const,
      }],
    },
  ], [server_filter_groups])

  const listing_sort_node = optionNode(
    1,
    <div className="listing-option-group">
      {desc_option_node[1]}
      <span className="listing-option-divider" aria-hidden="true">|</span>
      {sort_option_node[1]}
    </div>,
  )

  const listing_bar = (
    <ListingBar
      option_nodes={[
        listing_sort_node,
        ...filter_option_nodes,
        add_filter_node,
      ]}
    />
  )

  return [{
    sort_by,
    desc,
    filter_groups,
    listing_data,
    apply_listing_data,
    save_default_listing,
  }, listing_bar] as const
}
