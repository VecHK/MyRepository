import { forwardRef } from 'react'

import LibraryDotsIcon from './LibraryDotsIcon'

type Props = {
  open: boolean
  on_open: () => void
  on_close: () => void
}

const ItemMoreButton = forwardRef<HTMLDivElement, Props>(
  function ItemMoreButton({ open, on_open, on_close }, ref) {
    return (
      <div className="library-more icon-wrapper" ref={ref}>
        <LibraryDotsIcon className="library-more-icon icon" />
        <button
          type="button"
          className="click-area"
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
        />
      </div>
    )
  },
)

export default ItemMoreButton
