import LibraryDotsIcon from './LibraryDotsIcon'

export default function ItemMoreButton({
  open,
  on_open,
  on_close,
}: {
  open: boolean
  on_open: () => void
  on_close: () => void
}) {
  return (
    <button
      type="button"
      className="library-more"
      aria-label="项目菜单"
      aria-haspopup="menu"
      aria-expanded={open}
      onClick={event => {
        event.stopPropagation()
        if (open) {
          on_close()
        } else {
          on_open()
        }
      }}
      onDoubleClick={event => event.stopPropagation()}
    >
      <LibraryDotsIcon className="library-more-icon" />
    </button>
  )
}
