import { useMemo, useRef, useState } from 'react'

import type { Item, ItemID } from 'server/core/Item'
import type { Tag } from 'server/core/Tag'
import type { LibraryViewId } from './display'
import { useLibraryTagInfo } from './shared/useLibraryTagInfo'
import { useLibraryArrowNavigation } from './shared/useLibraryArrowNavigation'
import { LibraryTagContext } from './shared/LibraryTagContext'
import type { CoverClickEvent, LibraryViewProps, MenuPoint } from './types'
import { LIBRARY_VIEWS } from './view-registry'
import LibraryFogPlaceholder from './LibraryFogPlaceholder'
import ItemRawDataDialog from './shared/ItemRawDataDialog'
import ItemRenamePopover from './shared/ItemRenamePopover'
import ItemDeleteConfirmPopover from './shared/ItemDeleteConfirmPopover'
import TarDownloadPopover from './shared/TarDownloadPopover'
import './index.scss'

export default function Library({
  items,
  quick_tags,
  selected_id_list,
  view_id,
  multi_select,
  onClickCover,
  onSelectOnly,
  onToggleSelect,
  onRenameItem,
  onSetupBookTexture,
  onMarkReaded,
  onRebuildItemThumb,
  onDeleteItem,
  onOpenRelatedItems,
  onOpenGalleryItems,
  onToggleItemTag,
  onPrepareItemMenu,
  onReachEnd,
  onReachStart,
  restore_anchor = null,
  on_anchor_restored,
  preview_mode = false,
}: {
  items: Item[]
  quick_tags: Tag[]
  selected_id_list: ItemID[]
  view_id: LibraryViewId
  multi_select: boolean
  onClickCover: (event: CoverClickEvent, item_id: Item['id']) => void
  onSelectOnly: (item_id: ItemID) => void
  onToggleSelect: (item_id: ItemID) => void
  onRenameItem: (item: Item, title: string) => void | Promise<void>
  onSetupBookTexture: (item: Item) => void
  onMarkReaded: (item: Item) => void
  onRebuildItemThumb: (item: Item) => void
  onDeleteItem: (item: Item) => void
  onOpenRelatedItems: (item: Item) => void
  onOpenGalleryItems: (item: Item) => void
  onToggleItemTag: (item: Item, tag: Tag) => void | Promise<void>
  onPrepareItemMenu: (item_id: ItemID) => void
  onReachEnd?: () => void
  onReachStart?: () => void
  restore_anchor?: LibraryViewProps['restore_anchor']
  on_anchor_restored?: () => void
  preview_mode?: boolean
}) {
  const root_ref = useRef<HTMLDivElement>(null)
  const [menu_state, setMenuState] = useState<{
    item_id: ItemID
    point: MenuPoint | null
  } | null>(null)
  const [raw_data_item, setRawDataItem] = useState<Item | null>(null)
  const [rename_state, setRenameState] = useState<{
    item: Item
    point: MenuPoint
  } | null>(null)
  const [delete_state, setDeleteState] = useState<{
    item: Item
    point: MenuPoint
    message: string
  } | null>(null)
  const [tar_downloads, setTarDownloads] = useState<Array<{
    key: number
    item: Item
    point: MenuPoint
  }>>([])
  const tar_download_key_ref = useRef(0)
  const menu_item_id = menu_state?.item_id ?? null
  const menu_point = menu_state?.point ?? null
  const tag_info = useLibraryTagInfo()
  const all_item_ids = useMemo(() => items.map(item => item.id), [items])
  useLibraryArrowNavigation({
    root_ref,
    selected_id_list,
    all_item_ids,
    on_select_only: onSelectOnly,
  })

  const active_view = (
    LIBRARY_VIEWS.find(view => view.id === view_id) ??
    LIBRARY_VIEWS[0]
  )
  const ActiveView = active_view.Component

  const actions = {
    onClickCover,
    onSelectOnly,
    onToggleSelect,
    onOpenMenu: (item_id: ItemID, point?: MenuPoint) => {
      if (preview_mode) {
        onSelectOnly(item_id)
        return
      }
      onPrepareItemMenu(item_id)
      setMenuState({ item_id, point: point ?? null })
    },
    onCloseMenu: () => setMenuState(null),
    onRename: (item: Item, point: MenuPoint) => {
      setMenuState(null)
      setRenameState({ item, point })
    },
    onSetupBookTexture: (item: Item) => {
      setMenuState(null)
      onSetupBookTexture(item)
    },
    onMarkReaded: (item: Item) => {
      setMenuState(null)
      onMarkReaded(item)
    },
    onRebuildThumb: (item: Item) => {
      setMenuState(null)
      onRebuildItemThumb(item)
    },
    onViewRawData: (item: Item) => {
      setMenuState(null)
      setRawDataItem(item)
    },
    onDelete: (item: Item, point: MenuPoint, message: string) => {
      setMenuState(null)
      setDeleteState({ item, point, message })
    },
    onDownloadTar: (item: Item, point: MenuPoint) => {
      setMenuState(null)
      const key = tar_download_key_ref.current + 1
      tar_download_key_ref.current = key
      setTarDownloads(current => (
        current.some(download => download.item.id === item.id)
          ? current
          : [...current, { key, item, point }]
      ))
    },
    onOpenRelatedItems,
    onOpenGalleryItems,
    onToggleItemTag,
  }

  return (
    <div
      ref={root_ref}
      className={[
        'library-view',
        active_view.id === 'coverflow' ? 'library-view--coverflow' : '',
        preview_mode ? 'library-view--preview' : '',
      ].filter(Boolean).join(' ')}
    >
      {
        items.length === 0
          ? <div className="library-empty">暂无项目</div>
          : tag_info === null
            ? <LibraryFogPlaceholder count={items.length} view_id={active_view.id} />
          : (
            <LibraryTagContext.Provider value={tag_info}>
              <ActiveView
                items={items}
                quick_tags={quick_tags}
                selected_id_list={selected_id_list}
                multi_select={multi_select}
                preview_mode={preview_mode}
                menu_item_id={menu_item_id}
                menu_point={menu_point}
                onReachEnd={onReachEnd}
                onReachStart={onReachStart}
                restore_anchor={restore_anchor}
                on_anchor_restored={on_anchor_restored}
                actions={actions}
              />
            </LibraryTagContext.Provider>
          )
      }
      {raw_data_item !== null && (
        <ItemRawDataDialog
          item={raw_data_item}
          on_close={() => setRawDataItem(null)}
        />
      )}
      {delete_state !== null && (
        <ItemDeleteConfirmPopover
          point={delete_state.point}
          message={delete_state.message}
          on_cancel={() => setDeleteState(null)}
          on_confirm={() => {
            const target = delete_state.item
            setDeleteState(null)
            void Promise.resolve(onDeleteItem(target)).catch(error => {
              console.error('删除失败', error)
            })
          }}
        />
      )}
      {tar_downloads.map(download => (
        <TarDownloadPopover
          key={download.key}
          item={download.item}
          point={download.point}
          on_close={() => setTarDownloads(current => (
            current.filter(current_download => current_download.key !== download.key)
          ))}
        />
      ))}
      {rename_state !== null && (
        <ItemRenamePopover
          item={rename_state.item}
          point={rename_state.point}
          on_cancel={() => setRenameState(null)}
          on_submit={title => {
            const target = rename_state.item
            setRenameState(null)
            void Promise.resolve(onRenameItem(target, title)).catch(error => {
              console.error('重新命名失败', error)
            })
          }}
        />
      )}
    </div>
  )
}
