export default function LibraryViewActions({
  multi_select,
  on_toggle_multi_select,
  on_select_all,
}: {
  multi_select: boolean
  on_toggle_multi_select: () => void
  on_select_all: () => void
}) {
  return (
    <div className="library-view-actions">
      {multi_select && (
        <button
          type="button"
          className="library-select-all-button"
          onClick={on_select_all}
        >全选</button>
      )}
      <button
        type="button"
        className={`library-multi-select-button ${multi_select ? 'active' : ''}`}
        aria-pressed={multi_select}
        onClick={on_toggle_multi_select}
      >多选</button>
    </div>
  )
}
