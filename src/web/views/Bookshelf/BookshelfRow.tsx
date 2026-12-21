import type { Item, ItemID } from '../../../shared/item'
import type { CoverClickEvent } from '../Library/types'
import Book3D from './Book3D'

export default function BookshelfRow({
  items,
  onFlyOpen,
  onSetupTexture,
  flying_item_id,
}: {
  items: Item[]
  onFlyOpen: (item: Item, event: CoverClickEvent) => void
  onSetupTexture?: (item: Item) => void
  flying_item_id?: ItemID | null
}) {
  return (
    <div className="bookshelf-row">
      {items.map(item => (
        <Book3D
          key={item.id}
          item={item}
          onOpen={onFlyOpen}
          onSetupTexture={() => onSetupTexture?.(item)}
          is_flying_source={flying_item_id === item.id}
        />
      ))}
    </div>
  )
}
