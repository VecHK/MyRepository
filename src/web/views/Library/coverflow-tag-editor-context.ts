import { createContext, type ReactNode } from 'react'

import type { Item } from '../../../shared/item'

export type CoverFlowTagEditorRenderer = (active_item: Item) => ReactNode

export const CoverFlowTagEditorContext = createContext<CoverFlowTagEditorRenderer>(() => null)
