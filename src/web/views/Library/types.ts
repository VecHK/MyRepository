import type { Item, ItemID } from 'server/core/Item'

export type CoverClickEvent = {
  from: {
    height: number
    width: number
    top: number
    left: number
  }
  thumbBlobUrl: string
}

export type LibraryItemActions = {
  onClickCover: (event: CoverClickEvent, item_id: ItemID) => void
  onSelectOnly: (item_id: ItemID) => void
  onToggleSelect: (item_id: ItemID) => void
  onOpenMenu: (item_id: ItemID) => void
  onCloseMenu: () => void
  onRename: (item: Item) => void
}

export type LibraryViewProps = {
  items: Item[]
  selected_id_list: ItemID[]
  multi_select: boolean
  menu_item_id: ItemID | null
  actions: LibraryItemActions
}
