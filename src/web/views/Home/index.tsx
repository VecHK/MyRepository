import type { Item } from '../../../shared/item'
import type { FilterGroup } from '../../../shared/filter'
import type { QueryView } from '../QueryViews/query-view-data'
import { LibraryTagContext } from '../Library/shared/LibraryTagContext'
import { useLibraryTagInfo } from '../Library/shared/useLibraryTagInfo'
import type { CoverClickEvent } from '../Library/types'
import HomeShelf from './HomeShelf'
import HomeServerStatus from './HomeServerStatus'
import { useHomeShelves } from './useHomeShelves'
import './index.scss'

export default function HomeView({
  query_views,
  onOpenItem,
  onOpenBlobClean,
  refresh_key = 0,
  content_filter,
}: {
  query_views: QueryView[]
  onOpenItem: (item: Item, event: CoverClickEvent) => void
  onOpenBlobClean: () => void
  refresh_key?: number
  content_filter: FilterGroup | null
}) {
  const tag_info = useLibraryTagInfo()
  const { custom } = useHomeShelves({
    views: query_views,
    refresh_key,
    content_filter,
  })

  return (
    <LibraryTagContext.Provider value={tag_info}>
      <main className="home-view">
        <HomeServerStatus onOpenBlobClean={onOpenBlobClean} />

        {custom.map(shelf => (
          <HomeShelf
            key={shelf.view.id}
            title={shelf.view.name}
            subtitle="自定义栏目"
            state={shelf}
            onOpen={onOpenItem}
          />
        ))}
      </main>
    </LibraryTagContext.Provider>
  )
}
