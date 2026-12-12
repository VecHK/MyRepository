import { useEffect, useState } from 'react'

import type { Item, ItemID } from 'server/core/Item'
import {
  loadLibraryViewId,
  saveLibraryViewId,
  type LibraryViewId,
} from './display'
import ViewModeMenu from './ViewModeMenu'
import { useLibraryTagInfo } from './shared/useLibraryTagInfo'
import { LibraryTagContext } from './shared/LibraryTagContext'
import type { CoverClickEvent } from './types'
import {
  DEFAULT_LIBRARY_VIEW_ID,
  LIBRARY_VIEW_IDS,
  LIBRARY_VIEWS,
} from './view-registry'
import './index.scss'

export default function Library({
  items,
  selected_id_list,
  onClickCover,
  onSelectOnly,
  onToggleSelect,
  onClearSelection,
  onRenameItem,
}: {
  items: Item[]
  selected_id_list: ItemID[]
  onClickCover: (event: CoverClickEvent, item_id: Item['id']) => void
  onSelectOnly: (item_id: ItemID) => void
  onToggleSelect: (item_id: ItemID) => void
  onClearSelection: () => void
  onRenameItem: (item: Item) => void
}) {
  const [view_id, setViewId] = useState<LibraryViewId>(() => (
    loadLibraryViewId(LIBRARY_VIEW_IDS, DEFAULT_LIBRARY_VIEW_ID)
  ))
  const [multi_select, setMultiSelect] = useState(false)
  const [menu_item_id, setMenuItemId] = useState<ItemID | null>(null)
  const tag_info = useLibraryTagInfo()

  useEffect(() => {
    saveLibraryViewId(view_id)
  }, [view_id])

  const active_view = (
    LIBRARY_VIEWS.find(view => view.id === view_id) ??
    LIBRARY_VIEWS[0]
  )
  const ActiveView = active_view.Component

  const actions = {
    onClickCover,
    onSelectOnly,
    onToggleSelect,
    onOpenMenu: setMenuItemId,
    onCloseMenu: () => setMenuItemId(null),
    onRename: (item: Item) => {
      setMenuItemId(null)
      onRenameItem(item)
    },
  }

  return (
    <div className="library-view">
      <div className="library-view-toolbar">
        <div className="library-view-actions">
          <button
            type="button"
            className={`library-multi-select-button ${multi_select ? 'active' : ''}`}
            aria-pressed={multi_select}
            onClick={() => {
              if (multi_select) {
                onClearSelection()
              }
              setMenuItemId(null)
              setMultiSelect(value => !value)
            }}
          >多选</button>

          <ViewModeMenu
            views={LIBRARY_VIEWS}
            active_id={active_view.id}
            on_change={setViewId}
          />
        </div>
      </div>

      {
        items.length === 0
          ? <div className="library-empty">暂无项目</div>
          : (
            <LibraryTagContext.Provider value={tag_info}>
              <ActiveView
                items={items}
                selected_id_list={selected_id_list}
                multi_select={multi_select}
                menu_item_id={menu_item_id}
                actions={actions}
              />
            </LibraryTagContext.Provider>
          )
      }
    </div>
  )
}
