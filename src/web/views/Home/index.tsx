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
  const {
    featured,
    custom,
  } = useHomeShelves({
    views: query_views,
    refresh_key,
    content_filter,
  })

  return (
    <LibraryTagContext.Provider value={tag_info}>
      <main className="home-view">
        <HomeServerStatus onOpenBlobClean={onOpenBlobClean} />

        <HomeShelf
          title="精选"
          subtitle="依作者 Rank 精选，按发布时间从早到晚"
          state={featured}
          onOpen={onOpenItem}
        />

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
