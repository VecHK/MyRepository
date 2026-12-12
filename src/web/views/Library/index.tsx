import { useState } from 'react'

import type { Item, ItemID } from 'server/core/Item'
import type { LibraryViewId } from './display'
import { useLibraryTagInfo } from './shared/useLibraryTagInfo'
import { LibraryTagContext } from './shared/LibraryTagContext'
import type { CoverClickEvent } from './types'
import { LIBRARY_VIEWS } from './view-registry'
import './index.scss'

export default function Library({
  items,
  selected_id_list,
  view_id,
  multi_select,
  onClickCover,
  onSelectOnly,
  onToggleSelect,
  onRenameItem,
}: {
  items: Item[]
  selected_id_list: ItemID[]
  view_id: LibraryViewId
  multi_select: boolean
  onClickCover: (event: CoverClickEvent, item_id: Item['id']) => void
  onSelectOnly: (item_id: ItemID) => void
  onToggleSelect: (item_id: ItemID) => void
  onRenameItem: (item: Item) => void
}) {
  const [menu_item_id, setMenuItemId] = useState<ItemID | null>(null)
  const tag_info = useLibraryTagInfo()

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
