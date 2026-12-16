import type { Item } from 'server/core/Item'
import type { CoverClickEvent } from '../Library/types'
import HomeShelf from './HomeShelf'
import HomeRackBook from './HomeRackBook'
import { layoutHomeRackRows } from './home-rack'
import type { HomeShelfState } from './useHomeShelves'

function HomeRackRows({
  items,
  onOpen,
}: {
  items: Item[]
  onOpen: (item: Item, event: CoverClickEvent) => void
}) {
  const { top, bottom } = layoutHomeRackRows(items)
  return (
    <div className="home-rack-rows">
      <div className="home-rack-row is-top">
        {top.map(placement => (
          <HomeRackBook
            key={placement.item.id}
            placement={placement}
            onOpen={onOpen}
          />
        ))}
      </div>
      {bottom.length > 0 && (
        <div className="home-rack-row is-bottom">
          {bottom.map(placement => (
            <HomeRackBook
              key={placement.item.id}
              placement={placement}
              onOpen={onOpen}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function HomeRackLayers({ has_bottom }: { has_bottom: boolean }) {
  return (
    <div className="home-rack-layers" aria-hidden>
      <div className="home-rack-backboard is-top" />
      {/* {has_bottom && <div className="home-rack-lip is-top" />} */}
      {has_bottom && <div className="home-rack-backboard is-bottom" />}
      {has_bottom
        ? <div className="home-rack-lip is-bottom" />
        : <div className="home-rack-lip" />}
    </div>
  )
}

export default function HomeRackShelf({
  state,
  onOpen,
  title = '同人志',
  subtitle = 'has_multi_original / type/doujinshi',
  hide_header,
}: {
  state: HomeShelfState
  onOpen: (item: Item, event: CoverClickEvent) => void
  title?: string
  subtitle?: string
  hide_header?: boolean
}) {
  return (
    <HomeShelf
      title={title}
      subtitle={subtitle}
      state={state}
      onOpen={onOpen}
      hide_header={hide_header}
      scroll_class="home-rack-scroll"
      overlay={<HomeRackLayers has_bottom={state.items.length > 1} />}
      render_items={items => <HomeRackRows items={items} onOpen={onOpen} />}
    />
  )
}
