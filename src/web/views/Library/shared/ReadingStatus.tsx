import type { Item } from 'server/core/Item'
import { getReadingState } from '../display'

export default function ReadingStatus({ item }: { item: Item }) {
  const state = getReadingState(item)

  if (state.kind === 'new') {
    return <span className="library-status library-status-new">新增</span>
  }
  if (state.kind === 'finished') {
    return <span className="library-status library-status-finished">已读完</span>
  }
  return <span className="library-status">{state.percent}%</span>
}
