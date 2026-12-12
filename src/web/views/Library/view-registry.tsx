import type { ComponentType } from 'react'

import GridView from './views/GridView'
import ListView from './views/ListView'
import type { LibraryViewProps } from './types'

export type LibraryViewDefinition = {
  id: string
  label: string
  Component: ComponentType<LibraryViewProps>
}

export const DEFAULT_LIBRARY_VIEW_ID = 'grid'

export const LIBRARY_VIEWS: Array<LibraryViewDefinition> = [
  { id: 'grid', label: '网格', Component: GridView },
  { id: 'list', label: '列表', Component: ListView },
]

export const LIBRARY_VIEW_IDS = LIBRARY_VIEWS.map(view => view.id)
