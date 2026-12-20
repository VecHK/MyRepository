import { create } from 'zustand'

import type { Item, ItemID } from 'server/core/Item'

export type ItemChildrenWindowRecord = {
  id: number
  item_id: ItemID
  item_title: string
}

type ItemChildrenWindowStore = {
  windows: ItemChildrenWindowRecord[]
  open_window: (item: Item) => void
  close_window: (window_id: number) => void
}

let next_window_id = 1

export const useItemChildrenWindowStore = create<ItemChildrenWindowStore>((set) => ({
  windows: [],

  open_window(item) {
    set(state => {
      const existing = state.windows.find(window => window.item_id === item.id)
      if (existing !== undefined) {
        return {
          windows: [
            ...state.windows.filter(window => window.id !== existing.id),
            existing,
          ],
        }
      }
      const window: ItemChildrenWindowRecord = {
        id: next_window_id,
        item_id: item.id,
        item_title: item.title,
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
