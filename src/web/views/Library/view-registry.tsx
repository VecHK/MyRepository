import type { ComponentType } from 'react'

import GridView from './views/GridView'
import ListView from './views/ListView'
import CoverFlowView from './views/CoverFlowView'
import type { LibraryViewProps } from './types'
import { CoverFlowIcon, GridViewIcon, ListViewIcon } from './shared/ViewIcons'

export type LibraryViewDefinition = {
  id: string
  label: string
  Icon: ComponentType<{ className?: string }>
  Component: ComponentType<LibraryViewProps>
}

export const DEFAULT_LIBRARY_VIEW_ID = 'grid'

export const LIBRARY_VIEWS: Array<LibraryViewDefinition> = [
  { id: 'grid', label: '网格', Icon: GridViewIcon, Component: GridView },
  { id: 'list', label: '列表', Icon: ListViewIcon, Component: ListView },
  { id: 'coverflow', label: 'CoverFlow', Icon: CoverFlowIcon, Component: CoverFlowView },
]

export const LIBRARY_VIEW_IDS = LIBRARY_VIEWS.map(view => view.id)
