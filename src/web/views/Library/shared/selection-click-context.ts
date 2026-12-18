import { createContext, useContext } from 'react'

import type { ItemID } from 'server/core/Item'

export type SelectionClickPoint = {
  item_id: ItemID
  x: number
  y: number
  seq: number
  previous_editor_center: { x: number; y: number } | null
}

export type SelectionClickReporter = (
  item_id: ItemID,
  x: number,
  y: number,
) => void

export const SelectionClickContext = createContext<SelectionClickReporter | null>(null)

export function useSelectionClickReporter(): SelectionClickReporter | null {
  return useContext(SelectionClickContext)
}
