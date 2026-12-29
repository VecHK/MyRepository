import { useEffect, useState } from 'react'

import type { FilterGroup } from '../../../shared/filter'
import { requestAction } from 'web/api/action'
import { withContentPolicyFilter } from 'web/content-policy'
import { buildRankedMangaFilters } from '../RankQuery/query'
import { buildFeaturedAuthorFilters } from './home-filters'
import { loadHomeListing } from './home-listing'
import type { HomeShelfState } from './useHomeShelves'

const FEATURED_AUTHOR_LIMIT = 500
const FEATURED_ITEM_LIMIT = 200

function loading_state(): HomeShelfState {
  return { items: [], loading: true, error: null }
}

export function useFeaturedShelf({
  refresh_key = 0,
  content_filter,
}: {
  refresh_key?: number
  content_filter: FilterGroup | null
}): HomeShelfState {
  const [featured, setFeatured] = useState<HomeShelfState>(loading_state)

  useEffect(() => {
    let active = true
    setFeatured(prev => prev.items.length ? prev : loading_state())
    ;(async () => {
      const author_tag = await requestAction(
        'getTagIfNoexistsWillCreateIt',
        'type/author',
      )
      const authors = await loadHomeListing(
        buildFeaturedAuthorFilters(author_tag.id),
        'release_date',
        false,
        FEATURED_AUTHOR_LIMIT,
      )
      if (authors.length === 0) {
        return []
      }
      return loadHomeListing(
        withContentPolicyFilter(
          buildRankedMangaFilters(authors.map(author => author.title)),
          content_filter,
        ),
        'release_date',
        false,
        FEATURED_ITEM_LIMIT,
      )
    })().then(items => {
      if (active) {
        setFeatured({ items, loading: false, error: null })
      }
    }).catch(error => {
      if (active) {
        setFeatured({ items: [], loading: false, error })
      }
    })
    return () => {
      active = false
    }
  }, [content_filter, refresh_key])

  return featured
}
