import { item_tag_ids, type Item, type ItemID, type ItemRole } from '../../../shared/item'
import { viewedAt } from '../../../shared/attributes'
import type { Tag, TagID } from '../../../shared/tag'
import { MenuAction, MenuPopup, type MenuAnchor, type MenuPoint } from '../../components/Menu'
import { ItemSplits } from '../../workspace/SplitMenu'
import { formatItemDate, formatItemDateTime } from './display'
import QuickTagMenu from './QuickTagMenu'
import { download_single_item, get_download_label } from './shared/download'
import type { LibraryItemActions } from './types'

type ItemDates = {
  release_date: Date | null
  create_date: Date
  update_date: Date
}

type Presentation = { variant: 'sidebar' } | { variant?: 'popup'; anchor: MenuAnchor }

type Props = Presentation & {
  item_role?: ItemRole
  gallery?: boolean
  item_id: ItemID
  item_title: string
  has_children: boolean
  download_label?: string | null
  dates?: ItemDates
  quick_tags?: Tag[]
  item_tags?: TagID[]
  has_related_tags?: boolean
  on_new_document?: () => void
  on_new_directory?: (point: MenuPoint) => void
  on_open: () => void
  on_open_related_items?: () => void
  on_browse_children?: () => void
  on_toggle_tag?: (tag: Tag) => void | Promise<void>
  on_download?: (point: MenuPoint) => void
  on_rename: (point: MenuPoint) => void
  on_setup_book_texture?: () => void
  viewed_at?: number | null
  on_set_viewed?: (viewed: boolean) => void
  on_view_raw_data?: () => void
  on_delete: (point: MenuPoint, message: string) => void
  on_close?: () => void
}

function ItemDatesSection({ dates, sidebar, viewed_at }: { dates?: ItemDates; sidebar: boolean; viewed_at: number | null }) {
  const format = sidebar ? formatItemDateTime : formatItemDate
  const fields: [string, Date | null][] = dates ? [
    ['发布时间', dates.release_date],
    ['创建时间', dates.create_date],
    ['更新时间', dates.update_date],
  ] : []
  const viewedDate = viewed_at === null ? null : new Date(viewed_at)
  return (
    <div className="library-item-menu-dates">
      {fields.map(([label, date]) => (
        <div key={label} className="library-item-menu-date" title={date?.toISOString()}>
          <span>{label}</span>
          <span>{format(date)}</span>
        </div>
      ))}
      {viewedDate && (
        <div className="library-item-menu-date" title={viewedDate.toISOString()}>
          <span>已读时间</span>
          <span>{viewedDate.toLocaleString('zh-CN', { hour12: false })}</span>
        </div>
      )}
    </div>
  )
}

function ItemActions({
  item_role, item_id, item_title, gallery, has_children, has_related_tags, download_label,
  on_open, on_new_document, on_new_directory, on_browse_children, on_open_related_items,
  on_download, on_rename, on_setup_book_texture, viewed_at = null, on_set_viewed, on_view_raw_data, on_delete,
}: Props) {
  const isDocument = item_role === 'doc' || item_role === 'dir'
  function confirmDelete(point: MenuPoint) {
    const message = has_children
      ? `你确定要删除「${item_title}」吗？这个 item 含有子项目，删除会同时删除所有子项目。`
      : `你确定要删除「${item_title}」吗？`
    on_delete(point, message)
  }
  return (
    <div className="library-item-menu-actions" role="group" aria-label="项目操作">
      <MenuAction onSelect={on_open}>打开</MenuAction>
      <ItemSplits id={item_id} role={item_role} gallery={gallery} related={has_related_tags} />
      {on_new_document && <MenuAction onSelect={on_new_document}>新建文档</MenuAction>}
      {on_new_directory && <MenuAction onSelect={on_new_directory}>新建目录…</MenuAction>}
      {has_children && !isDocument && on_browse_children && (
        <MenuAction onSelect={on_browse_children}>浏览子Item</MenuAction>
      )}
      {has_related_tags && on_open_related_items && (
        <MenuAction onSelect={on_open_related_items}>查看关联项……</MenuAction>
      )}
      {download_label && on_download && <MenuAction onSelect={on_download}>{download_label}</MenuAction>}
      <MenuAction onSelect={on_rename}>重新命名…</MenuAction>
      <MenuAction onSelect={() => void navigator.clipboard?.writeText(String(item_id)).catch(() => undefined)}>
        复制itemID=({item_id})
      </MenuAction>
      {!isDocument && on_setup_book_texture && <MenuAction onSelect={on_setup_book_texture}>设定图书贴图</MenuAction>}
      {item_role === 'entity' && on_set_viewed && <>
        {has_children && <MenuAction onSelect={() => on_set_viewed(true)}>
          {viewed_at === null ? '标记为已读' : '更新已读时间'}
        </MenuAction>}
        {viewed_at !== null && <MenuAction onSelect={() => on_set_viewed(false)}>取消已读</MenuAction>}
      </>}
      {on_view_raw_data && <MenuAction onSelect={on_view_raw_data}>查看原始数据</MenuAction>}
      <MenuAction danger onSelect={confirmDelete}>删除</MenuAction>
    </div>
  )
}

export default function ItemMenu(props: Props) {
  const { dates, quick_tags = [], item_tags = [], on_toggle_tag, on_close } = props
  const sidebar = props.variant === 'sidebar'
  const tags = on_toggle_tag && quick_tags.length > 0 && (
    <QuickTagMenu quick_tags={quick_tags} item_tags={item_tags} on_toggle_tag={on_toggle_tag} />
  )
  const viewed_at = props.viewed_at ?? null
  const metadata = (dates || viewed_at !== null) && (
    <ItemDatesSection dates={dates} sidebar={sidebar} viewed_at={viewed_at} />
  )
  const before = sidebar ? metadata : tags
  const after = sidebar ? tags : metadata
  const content = <>
    {before}
    {before && <hr className="library-item-menu-divider" />}
    <ItemActions {...props} />
    {after && <hr className="library-item-menu-divider" />}
    {after}
  </>

  if (sidebar) {
    return (
      <div className="library-item-menu coverflow-sidebar-menu" role="menu" aria-label="当前项目操作"
        onPointerDown={event => event.stopPropagation()}
        onClick={event => event.stopPropagation()}
        onDoubleClick={event => event.stopPropagation()}
        onContextMenu={event => {
          event.preventDefault()
          event.stopPropagation()
        }}>
        {content}
      </div>
    )
  }
  return (
    <MenuPopup anchor={props.anchor} align={props.anchor.point ? 'start' : 'end'}
      className="library-item-menu library-item-menu--popup" label="项目操作" onClose={() => on_close?.()}>
      {content}
    </MenuPopup>
  )
}

type LibraryMenuProps = Presentation & Pick<Props, 'gallery' | 'dates' | 'quick_tags' | 'has_related_tags' | 'on_open'> & {
  item: Item
  actions: LibraryItemActions
}

export function LibraryItemMenu({ item, actions, ...props }: LibraryMenuProps) {
  const download_label = get_download_label(item)
  return (
    <ItemMenu
      {...props}
      item_role={item.role}
      item_id={item.id}
      item_title={item.title}
      item_tags={item_tag_ids(item)}
      has_children={item.children.length > 0}
      download_label={download_label}
      on_toggle_tag={tag => actions.onToggleItemTag(item, tag)}
      on_open_related_items={() => actions.onOpenRelatedItems(item)}
      on_browse_children={() => actions.onBrowseChildren(item)}
      on_download={point => {
        if (download_label === '导出') actions.onDownloadTar(item, point)
        else download_single_item(item)
      }}
      on_rename={point => actions.onRename(item, point)}
      on_setup_book_texture={() => actions.onSetupBookTexture(item)}
      viewed_at={viewedAt(item.attributes)}
      on_set_viewed={viewed => actions.onSetViewed(item, viewed)}
      on_view_raw_data={() => actions.onViewRawData(item)}
      on_delete={(point, message) => actions.onDelete(item, point, message)}
      on_close={actions.onCloseMenu}
    />
  )
}
