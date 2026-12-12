import { forwardRef } from 'react'

import LibraryDotsIcon from './LibraryDotsIcon'

type Props = {
  open: boolean
  on_open: () => void
  on_close: () => void
}

const ItemMoreButton = forwardRef<HTMLButtonElement, Props>(
  function ItemMoreButton({ open, on_open, on_close }, ref) {
    return (
      <button
        ref={ref}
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
  },
)

export default ItemMoreButton
