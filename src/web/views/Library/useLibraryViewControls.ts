import { useEffect, useState } from 'react'

import {
  parseLibraryViewId,
  type LibraryViewId,
} from './display'
import {
  DEFAULT_LIBRARY_VIEW_ID,
  LIBRARY_VIEW_IDS,
} from './view-registry'

/**
 * In-memory view mode for non-query pages such as related items, gallery
 * children, rank, and tag management.
 *
 * It is intentionally not persisted. page_key makes the temporary mode start
 * at Grid again when the user moves to another page.
 */
export function useLibraryViewControls(page_key: string) {
  const [state, setState] = useState<{
    page_key: string
    view_id: LibraryViewId
  }>({
    page_key,
    view_id: DEFAULT_LIBRARY_VIEW_ID,
  })
  const [multi_select, setMultiSelect] = useState(false)

  useEffect(() => {
    setMultiSelect(false)
    setState(current => (
      current.page_key === page_key
        ? current
        : { page_key, view_id: DEFAULT_LIBRARY_VIEW_ID }
    ))
  }, [page_key])

  const view_id = state.page_key === page_key
    ? state.view_id
    : DEFAULT_LIBRARY_VIEW_ID

  function setViewId(next_view_id: LibraryViewId) {
    setState({
      page_key,
      view_id: parseLibraryViewId(
        next_view_id,
        LIBRARY_VIEW_IDS,
        DEFAULT_LIBRARY_VIEW_ID,
      ),
    })
  }

  return {
    view_id,
    setViewId,
    multi_select,
    setMultiSelect,
  }
}
