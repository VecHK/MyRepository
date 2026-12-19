import type { Item } from 'server/core/Item'

import { SelectedItemsTagEditor } from '../sidebar'

export default function BulkTransformTagSidebar({
  active_item,
  selected_items,
  on_items_update,
  blocked = false,
}: {
  active_item: Item | null
  selected_items: Item[]
  on_items_update: (items: Pick<Item, 'id' | 'tags'>[]) => Promise<boolean>
  blocked?: boolean
}) {
  return (
    <aside
      className={`bulk-transform-tag-sidebar${blocked ? ' is-blocked' : ''}`}
      aria-label="当前项目标签"
      {...(blocked ? { inert: '' } : {})}
    >
      <div className="bulk-transform-tag-sidebar-heading">当前项目</div>
      {active_item === null
        ? (
          <p className="bulk-transform-tag-sidebar-hint">
            设置筛选器后，在预览中选择项目即可查看和编辑标签。
          </p>
        )
        : (
          <>
            <h2 className="bulk-transform-tag-sidebar-title">
              {active_item.title}
            </h2>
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
                  在预览中选择项目后，可在这里编辑它的标签。
                </p>
              )}
          </>
        )}
    </aside>
  )
}
