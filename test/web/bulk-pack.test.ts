import { afterEach, expect, test, vi } from 'vitest'
import { requestAction } from '../../src/web/api/action'
import { RepositoryGate } from '../../src/web/api/repository-actions'
import { itemID } from '../../src/shared/item'
import {
  create_step_draft, get_step_drafts_error, to_complete_steps, to_step_draft,
} from '../../src/web/views/BulkTransform/BulkStepEditor'
import { describePack, processPack, scanPackMetadata } from '../../src/web/views/BulkTransform/bulk-pack'
import { describe_bulk_step, plan_bulk_transform } from '../../src/web/views/BulkTransform/bulk-transform'
import { makeItemView } from './item-view-fixtures'

vi.mock('../../src/web/api/action', () => ({ requestAction: vi.fn() }))
const request = vi.mocked(requestAction)
afterEach(() => { request.mockReset() })

test('migration is a single final step, not an Item patch', async () => {
  const step = create_step_draft(1, 'migrate_to_pack')
  const metadata = create_step_draft(2, 'set_release_date')
  expect(get_step_drafts_error([metadata, step])).toBeNull()
  expect(get_step_drafts_error([step, metadata])).toMatch(/最后/)
  expect(get_step_drafts_error([step, step])).toMatch(/一次/)
  const steps = to_complete_steps([step])
  expect(to_step_draft(steps[0])).toEqual(step)
  expect(describe_bulk_step(steps[0])).toBe('将 Blob 迁入 Pack')
  expect(plan_bulk_transform([makeItemView()], steps)).toEqual([])
  expect(await scanPackMetadata('plan', [], () => false, vi.fn())).toEqual([])
  expect(request).not.toHaveBeenCalled()
})

test('mixed tag steps prefilter only the frozen roots, without loading Item views', async () => {
  const steps = [{ id: 1, kind: 'append' as const, tag: { id: itemID(3), title: 'tag', attributes: {} } }]
  request.mockResolvedValueOnce([itemID(1)]).mockResolvedValueOnce([])
  expect(await scanPackMetadata('plan', steps, () => false, vi.fn())).toEqual([1])
  expect(request.mock.calls).toEqual([
    ['bulkPackItemIds', { plan: 'plan', steps }],
    ['bulkPackItemIds', { plan: 'plan', steps, after_id: 1 }],
  ])
})

const page = {
  checked: 2, total: 4, locations: 1, bytes: 30,
  skipped: { packed: 0, disabled: 1, invalid: 0, pending: 0, changed: 0, missing: 0, too_large: 0 },
  next: 'a'.repeat(64),
}

test('preview accumulates page totals and reasons without taking a lock', async () => {
  request.mockResolvedValueOnce(page).mockResolvedValueOnce({ ...page, next: null })
  const result = await processPack({ plan: 'p', migrate: false, cancelled: () => false, progress: vi.fn() })
  expect(result).toMatchObject({ checked: 4, total: 4, locations: 2, bytes: 60, skipped: { disabled: 2 } })
  expect(describePack(result!)).toContain('未启用的存储用途 2')
  expect(request.mock.calls.map(([action]) => action)).toEqual(['previewBulkPack', 'previewBulkPack'])
})

test('retry continues the saved Pack cursor without replaying metadata or recounting earlier pages', async () => {
  request.mockResolvedValueOnce({ message: 'done' })
    .mockResolvedValueOnce({ ...page, next: null }).mockResolvedValueOnce({ message: 'done' })
  const result = await processPack({
    plan: 'p', migrate: true, resume: page, cancelled: () => false, progress: vi.fn(),
  })
  expect(request.mock.calls).toEqual([
    ['lock'], ['migrateBulkPackInLock', { plan: 'p', after: page.next }], ['unlock'],
  ])
  expect(result).toMatchObject({ checked: 4, locations: 2, bytes: 60, next: null })
})

test('pause releases the repository; resume continues the cursor and cancellation ends after the current batch', async () => {
  let paused = false
  let cancelled = false
  const waiting = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  request.mockImplementation(async action => {
    if (action === 'migrateBulkPackInLock') {
      if (paused) cancelled = true
      return { ...page, next: paused ? 'b'.repeat(64) : page.next }
    }
    return { message: 'done' }
  })
  const task = processPack({
    plan: 'p', migrate: true, cancelled: () => cancelled,
    progress: () => { paused = true },
    waitIfPaused: async () => {
      if (paused) {
        waiting.resolve()
        await resume.promise
      }
    },
  })
  await waiting.promise
  expect(request.mock.calls.map(([action]) => action)).toEqual(['lock', 'migrateBulkPackInLock', 'unlock'])
  resume.resolve()
  await task
  expect(request.mock.calls[4]).toEqual(['migrateBulkPackInLock', { plan: 'p', after: page.next }])
  expect(request.mock.calls[5]).toEqual(['unlock'])
  expect(request).toHaveBeenCalledTimes(6)
})

test('migration errors still release the lock, repository gate lets only the migration batch through', async () => {
  const gate = new RepositoryGate()
  const sent: string[] = []
  request.mockImplementation(action => gate.run(action, async () => {
    sent.push(action)
    if (action === 'migrateBulkPackInLock') {
      void gate.run('previewBulkPack', async () => sent.push('preview'))
      throw new Error('busy')
    }
    return { message: 'done' }
  }))
  await expect(processPack({
    plan: 'p', migrate: true, cancelled: () => false, progress: vi.fn(),
  })).rejects.toThrow('busy')
  expect(sent).toEqual(['lock', 'migrateBulkPackInLock', 'unlock', 'preview'])
})
