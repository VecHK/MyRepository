import type { FilterGroup } from '../../../shared/filter'

import { buildQueryViewExclusion } from '../RankQuery/query'

/**
 * Bulk conversion is independent of the global content policy. It only uses
 * the filters set on this page and still excludes saved query-view items.
 */
export function build_bulk_transform_filter_groups(
  server_filter_groups: readonly FilterGroup[],
): FilterGroup[] {
  return [
    ...server_filter_groups,
    buildQueryViewExclusion(),
  ]
}
