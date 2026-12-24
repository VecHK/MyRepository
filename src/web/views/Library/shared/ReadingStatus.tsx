import type { Item } from '../../../../shared/item'
import { viewedAt } from '../../../../shared/attributes'
import {
  getReadingState,
  getUnreadTagLabel,
  hasMediaTypeTag,
} from '../display'
import { useLibraryTagInfo } from './LibraryTagContext'

export default function ReadingStatus({ item }: { item: Item }) {
  const tag_info = useLibraryTagInfo()
  const state = getReadingState(item)

  if (viewedAt(item.attributes) !== null) {
    return <span className="library-status library-status-finished">已读</span>
  }
  if (state.kind === 'new') {
    if (tag_info === null) {
      return <span className="library-status library-status-unread">新增</span>
    }
    if (hasMediaTypeTag(item, tag_info.allowed_type_ids)) {
      return <span className="library-status library-status-unread">新增</span>
    }

    const label = getUnreadTagLabel(item, tag_info)
    return label === null
      ? null
      : <span className="library-status">{label}</span>
  }
  if (state.kind === 'finished') {
    return <span className="library-status">100%</span>
  }
  return <span className="library-status">{state.percent}%</span>
}
