import { useEffect, useState } from 'react'

import type { Item, ItemID } from 'server/core/Item'
import type { CoverClickEvent } from '../Library/types'
import Book3D from './Book3D'

export default function BookshelfRow({
  items,
  onOpen,
}: {
  items: Item[]
  onOpen: (item: Item, event: CoverClickEvent) => void
}) {
  const [expanded_id, setExpandedId] = useState<ItemID | null>(null)

  useEffect(() => {
    if (expanded_id === null) {
      return
    }
    function on_pointer_down(event: PointerEvent) {
      const target = event.target as Element
      if (target.closest('.book-3d-slot.is-expanded') !== null) {
        return
      }
      setExpandedId(null)
    }
    document.addEventListener('pointerdown', on_pointer_down, true)
    return () => {
      document.removeEventListener('pointerdown', on_pointer_down, true)
    }
  }, [expanded_id])

  return (
    <div className="bookshelf-row">
      {items.map(item => (
        <Book3D
          key={item.id}
          item={item}
          expanded={expanded_id === item.id}
          onExpand={() => setExpandedId(item.id)}
          onOpen={(book, event) => {
            setExpandedId(null)
            onOpen(book, event)
          }}
        />
      ))}
    </div>
  )
}
