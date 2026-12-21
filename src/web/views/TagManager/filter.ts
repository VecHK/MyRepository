import type { FilterGroup } from '../../../shared/filter'
import type { TagID } from '../../../shared/tag'
import { buildQueryViewExclusion } from '../RankQuery/query'

export function buildTagManagerFilterGroups(tag_id: TagID): FilterGroup[] {
  return [
    {
      invert: false,
      logic: 'and',
      rules: [{
        name: 'has_tag',
        input: tag_id,
        logic: 'and',
        invert: false,
      }],
    },
    buildQueryViewExclusion(),
  ]
}
