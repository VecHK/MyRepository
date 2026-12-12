import type { LibraryViewId } from './display'
import ViewModeMenu from './ViewModeMenu'
import { LIBRARY_VIEWS } from './view-registry'

export default function LibraryViewActions({
  view_id,
  multi_select,
  on_view_change,
  on_toggle_multi_select,
}: {
  view_id: LibraryViewId
  multi_select: boolean
  on_view_change: (view_id: LibraryViewId) => void
  on_toggle_multi_select: () => void
}) {
  return (
    <div className="library-view-actions">
      <button
        type="button"
        className={`library-multi-select-button ${multi_select ? 'active' : ''}`}
        aria-pressed={multi_select}
        onClick={on_toggle_multi_select}
      >多选</button>

      <ViewModeMenu
        views={LIBRARY_VIEWS}
        active_id={view_id}
        on_change={on_view_change}
      />
    </div>
  )
}
