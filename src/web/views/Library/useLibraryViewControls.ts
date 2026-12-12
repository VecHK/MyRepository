import { useEffect, useState } from 'react'

import {
  loadLibraryViewId,
  saveLibraryViewId,
  type LibraryViewId,
} from './display'
import {
  DEFAULT_LIBRARY_VIEW_ID,
  LIBRARY_VIEW_IDS,
} from './view-registry'

export function useLibraryViewControls() {
  const [view_id, setViewId] = useState<LibraryViewId>(() => (
    loadLibraryViewId(LIBRARY_VIEW_IDS, DEFAULT_LIBRARY_VIEW_ID)
  ))
  const [multi_select, setMultiSelect] = useState(false)

  useEffect(() => {
    saveLibraryViewId(view_id)
  }, [view_id])

  return {
    view_id,
    setViewId,
    multi_select,
    setMultiSelect,
  }
}
