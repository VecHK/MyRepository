import type { ReactNode } from 'react'

import type { Item, ItemID } from '../../../shared/item'
import type { CoverClickEvent } from '../Library/types'
import BookshelfRow from '../Bookshelf/BookshelfRow'
import HomeShelf from '../Home/HomeShelf'
import type { HomeShelfState } from '../Home/useHomeShelves'

export default function ViewedSpineShelf({
  title,
  subtitle,
  controls,
  state,
  onOpen,
  hide_header,
  flying_item_id,
  onFlyOpen,
  onSetupTexture,
}: {
  title: string
  subtitle?: string
  controls?: ReactNode
  state: HomeShelfState
  onOpen: (item: Item, event: CoverClickEvent) => void
  hide_header?: boolean
  flying_item_id?: ItemID | null
  onFlyOpen: (item: Item, event: CoverClickEvent) => void
  onSetupTexture?: (item: Item) => void
}) {
  return (
    <HomeShelf
      title={title}
      subtitle={subtitle}
      controls={controls}
      state={state}
      onOpen={onOpen}
      hide_header={hide_header}
      scroll_class="bookshelf-scroll"
      shelf_board
      render_items={items => (
        <BookshelfRow
          items={items}
          flying_item_id={flying_item_id}
          onFlyOpen={onFlyOpen}
          onSetupTexture={onSetupTexture}
        />
      )}
    />
  )
}
