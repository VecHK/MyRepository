import type { Item, ItemID } from 'server/core/Item'
import type { CoverClickEvent } from '../Library/types'
import Book3D from './Book3D'

export default function BookshelfRow({
  items,
  onFlyOpen,
  flying_item_id,
}: {
  items: Item[]
  onFlyOpen: (item: Item, event: CoverClickEvent) => void
  flying_item_id?: ItemID | null
}) {
  return (
    <div className="bookshelf-row">
      {items.map(item => (
        <Book3D
          key={item.id}
          item={item}
          onOpen={onFlyOpen}
          is_flying_source={flying_item_id === item.id}
        />
      ))}
    </div>
  )
}
