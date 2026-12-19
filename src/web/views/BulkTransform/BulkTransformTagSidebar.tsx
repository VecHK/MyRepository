import type { Item } from 'server/core/Item'

import { SelectedItemsTagEditor } from '../sidebar'

export default function BulkTransformTagSidebar({
  selected_items,
  on_items_update,
  blocked = false,
}: {
  selected_items: Item[]
  on_items_update: (items: Pick<Item, 'id' | 'tags'>[]) => Promise<boolean>
  blocked?: boolean
}) {
  return (
    <aside
      className={`bulk-transform-tag-sidebar${blocked ? ' is-blocked' : ''}`}
      aria-label="选中项的标签"
      {...(blocked ? { inert: '' } : {})}
    >
      <div className="bulk-transform-tag-sidebar-content">
        {selected_items.length > 0
          ? (
            <div className="bulk-transform-tag-editor-slot">
              <SelectedItemsTagEditor
                selected_items={selected_items}
                onItemsUpdate={on_items_update}
                view_id="coverflow"
                selection_click={null}
                embedded
              />
            </div>
          )
          : (
            <p className="bulk-transform-tag-sidebar-hint">
              暂未选择项目
            </p>
          )}
      </div>
    </aside>
  )
}
