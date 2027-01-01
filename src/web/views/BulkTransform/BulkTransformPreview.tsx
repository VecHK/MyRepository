import type { Item, ItemID } from '../../../shared/item'
import type { Tag } from '../../../shared/tag'

import Library from '../Library'
import type { LibraryViewId } from '../Library/display'
import LibraryViewActions from '../Library/LibraryViewActions'
import ViewModeMenu from '../Library/ViewModeMenu'
import { LIBRARY_VIEWS } from '../Library/view-registry'

function ignore() {}

export function BulkTransformPreviewHead({
  view_id,
  multi_select,
  on_select_all,
  on_toggle_multi_select,
  on_view_change,
  existing_covers_only = false,
  blocked = false,
}: {
  view_id: LibraryViewId
  multi_select: boolean
  on_select_all: () => void
  on_toggle_multi_select: () => void
  on_view_change: (view_id: LibraryViewId) => void
  existing_covers_only?: boolean
  blocked?: boolean
}) {
  return (
    <div
      className={[
        'bulk-transform-preview-head',
        blocked ? 'is-blocked' : '',
      ].filter(Boolean).join(' ')}
      {...(blocked ? { inert: '' } : {})}
    >
      <div className="bulk-transform-preview-title">预览</div>
      <div className="bulk-transform-preview-tools">
        <ViewModeMenu
          views={existing_covers_only ? LIBRARY_VIEWS.filter(view => view.id !== 'coverflow') : LIBRARY_VIEWS}
          active_id={view_id}
          on_change={on_view_change}
          menu_align="start"
        />
        <LibraryViewActions
          multi_select={multi_select}
          on_toggle_multi_select={on_toggle_multi_select}
          on_select_all={on_select_all}
        />
      </div>
    </div>
  )
}

export default function BulkTransformPreview({
  items,
  quick_tags,
  selected_id_list,
  view_id,
  multi_select,
  on_select_only,
  on_toggle_select,
  on_select_many,
  blocked = false,
}: {
  items: Item[]
  quick_tags: Tag[]
  selected_id_list: ItemID[]
  view_id: LibraryViewId
  multi_select: boolean
  on_select_only: (item_id: ItemID) => void
  on_toggle_select: (item_id: ItemID) => void
  on_select_many: (item_ids: ItemID[]) => void
  blocked?: boolean
}) {
  return (
    <section
      className={[
        'bulk-transform-panel',
        'bulk-transform-preview-panel',
        blocked ? 'is-blocked' : '',
      ].filter(Boolean).join(' ')}
      {...(blocked ? { inert: '' } : {})}
    >
      <div className="bulk-transform-preview-view">
        <Library
          items={items}
          quick_tags={quick_tags}
          selected_id_list={selected_id_list}
          view_id={view_id}
          multi_select={multi_select}
          preview_mode
          onClickCover={ignore}
          onSelectOnly={on_select_only}
          onToggleSelect={on_toggle_select}
          onSelectMany={on_select_many}
          onRenameItem={ignore}
          onSetupBookTexture={ignore}
          onSetViewed={ignore}
          onDeleteItem={ignore}
          onOpenRelatedItems={ignore}
          onOpenGalleryItems={ignore}
          onToggleItemTag={ignore}
          onPrepareItemMenu={ignore}
        />
      </div>
    </section>
  )
}
