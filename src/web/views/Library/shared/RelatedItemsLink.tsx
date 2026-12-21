import type { Item } from '../../../../shared/item'

export default function RelatedItemsLink({
  item,
  on_open,
}: {
  item: Item
  on_open: () => void
}) {
  return (
    <button
      type="button"
      className="library-related-items-link"
      aria-label={`查看「${item.title}」的关联项`}
      title="查看关联项"
      onClick={event => {
        event.stopPropagation()
        on_open()
      }}
      onDoubleClick={event => event.stopPropagation()}
    >
      <svg
        className="library-related-items-link-icon"
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
      </svg>
    </button>
  )
}
