import { createContext, type ReactNode } from 'react'

import type { Item } from 'server/core/Item'

export type CoverFlowTagEditorRenderer = (active_item: Item) => ReactNode

export const CoverFlowTagEditorContext = createContext<CoverFlowTagEditorRenderer>(() => null)
