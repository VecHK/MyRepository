import type { ActionRouteTable } from 'server/api'
import type { ItemID } from '../../../shared/item'
import { requestAction } from 'web/api/action'
import { steps_are_tag_only, type BulkStep } from './bulk-transform'
import { scan_bulk_transform_planned_ids } from './bulk-transform-scan'

export type PackProgress = Awaited<ReturnType<ActionRouteTable['previewBulkPack']>>

const reasons: Record<keyof PackProgress['skipped'], string> = {
  packed: '已在 Pack',
  disabled: '未启用的存储用途',
  too_large: '超过阈值',
  missing: '文件缺失',
  invalid: '无效或不可读',
  pending: '已有后台迁移任务',
  changed: '复核时不可迁移',
}

export function describePack(progress: PackProgress) {
  const skipped = (Object.keys(reasons) as (keyof PackProgress['skipped'])[])
    .filter(key => progress.skipped[key])
    .map(key => `${reasons[key]} ${progress.skipped[key]}`)
  return `${progress.locations} 个独立文件位置（${progress.bytes.toLocaleString()} 字节）` +
    (skipped.length ? `；跳过：${skipped.join('、')}` : '')
}

// Read the same frozen roots as migration. Fields/expressions only need one
// page of full Items at a time; the tag-only path still uses the SQL predicate.
export async function scanPackMetadata(
  plan: string, steps: readonly BulkStep[], is_cancelled: () => boolean, on_progress: (count: number) => void,
) {
  const ids: ItemID[] = []
  if (!steps.length) return ids
  let after_id: ItemID | undefined
  const tags = steps_are_tag_only(steps) ? [...steps] : undefined
  while (!is_cancelled()) {
    const page: ItemID[] = await requestAction('bulkPackItemIds', { plan, after_id, steps: tags })
    if (!page.length || is_cancelled()) break
    const changed = tags ? page : await scan_bulk_transform_planned_ids({ ids: page, steps, is_cancelled })
    ids.push(...changed)
    if (!is_cancelled()) on_progress(ids.length)
    after_id = page.at(-1)
  }
  return ids
}

export async function processPack({
  plan, migrate, cancelled, waitIfPaused, progress, resume,
}: {
  plan: string
  migrate: boolean
  cancelled: () => boolean
  waitIfPaused?: () => Promise<void>
  progress: (current: PackProgress) => void
  resume?: PackProgress | null
}) {
  let current = resume
  if (current?.next === null) return current
  let after = current?.next ?? undefined
  while (!cancelled()) {
    await waitIfPaused?.()
    if (cancelled()) break
    let page: PackProgress
    if (migrate) {
      await requestAction('lock')
      try {
        if (cancelled()) break
        page = await requestAction('migrateBulkPackInLock', { plan, after })
      } finally {
        await requestAction('unlock')
      }
    } else {
      page = await requestAction('previewBulkPack', { plan, after })
    }
    const { next, skipped: pageSkipped, ...counts } = page
    const skipped = { ...pageSkipped }
    if (current) {
      counts.checked += current.checked
      counts.locations += current.locations
      counts.bytes += current.bytes
      for (const key of Object.keys(skipped) as (keyof PackProgress['skipped'])[]) {
        skipped[key] += current.skipped[key]
      }
    }
    current = { ...counts, skipped, next }
    if (!cancelled() || migrate) progress(current)
    if (!next) break
    if (after && next <= after) throw new Error('Pack 查询分页没有前进')
    after = next
  }
  return current
}
