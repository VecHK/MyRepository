import type { Item, ItemID } from 'server/core/Item'
import type { Tag } from 'server/core/Tag'
import type { ListingAnchor } from './shared/listing-anchor-storage'

export type CoverClickEvent = {
  from: {
    height: number
    width: number
    top: number
    left: number
  }
  thumbBlobUrl: string
}

export type MenuPoint = {
  x: number
  y: number
}

export type LibraryItemActions = {
  onClickCover: (event: CoverClickEvent, item_id: ItemID) => void
  onSelectOnly: (item_id: ItemID) => void
  onToggleSelect: (item_id: ItemID) => void
  onSelectMany: (item_ids: ItemID[]) => void
  onOpenMenu: (item_id: ItemID, point?: MenuPoint) => void
  onCloseMenu: () => void
  onRename: (item: Item, point: MenuPoint) => void
  onSetupBookTexture: (item: Item) => void
  onMarkReaded: (item: Item) => void
  onRebuildThumb: (item: Item) => void
  onViewRawData: (item: Item) => void
  onDelete: (item: Item, point: MenuPoint, message: string) => void
  onDownloadTar: (item: Item, point: MenuPoint) => void
  onOpenRelatedItems: (item: Item) => void
  onOpenGalleryItems: (item: Item) => void
  onBrowseChildren: (item: Item) => void
  onToggleItemTag: (item: Item, tag: Tag) => void | Promise<void>
}

export type LibraryViewProps = {
  items: Item[]
  quick_tags: Tag[]
  selected_id_list: ItemID[]
  multi_select: boolean
  item_drag_enabled: boolean
  preview_mode?: boolean
  menu_item_id: ItemID | null
  menu_point: MenuPoint | null
  onReachEnd?: () => void
  onReachStart?: () => void
  restore_anchor?: ListingAnchor | null
  on_anchor_restored?: () => void
  actions: LibraryItemActions
}
