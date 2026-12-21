import { create } from 'zustand'

import type { Item, ItemID } from '../../../../shared/item'
import type { Tag } from '../../../../shared/tag'

export type ItemChildrenWindowRecord = {
  id: number
  item_id: ItemID
  item_title: string
  quick_tags: Tag[]
}

type ItemChildrenWindowStore = {
  windows: ItemChildrenWindowRecord[]
  open_window: (item: Item, quick_tags: Tag[]) => void
  close_window: (window_id: number) => void
}

let next_window_id = 1

export const useItemChildrenWindowStore = create<ItemChildrenWindowStore>((set) => ({
  windows: [],

  open_window(item, quick_tags) {
    set(state => {
      const existing = state.windows.find(window => window.item_id === item.id)
      if (existing !== undefined) {
        return {
          windows: [
            ...state.windows.filter(window => window.id !== existing.id),
            { ...existing, item_title: item.title, quick_tags },
          ],
        }
      }
      const window: ItemChildrenWindowRecord = {
        id: next_window_id,
        item_id: item.id,
        item_title: item.title,
        quick_tags,
      }
      next_window_id += 1
      return { windows: [...state.windows, window] }
    })
  },

  close_window(window_id) {
    set(state => ({
      windows: state.windows.filter(window => window.id !== window_id),
    }))
  },
}))
