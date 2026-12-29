import { requestAction } from '../../src/web/api/action'
import { itemID } from '../../src/shared/item'
import {
  scan_bulk_transform_ids,
  scan_bulk_transform_planned_ids,
} from '../../src/web/views/BulkTransform/bulk-transform-scan'
import { makeItemView } from './item-view-fixtures'

vi.mock('../../src/web/api/action', () => ({
  requestAction: vi.fn(),
}))

const mocked_request = vi.mocked(requestAction)

afterEach(() => {
  mocked_request.mockReset()
})

test('scans matching IDs 1000 at a time and reports every accumulated count', async () => {
  const all_ids = Array.from({ length: 2234 }, (_, index) => index + 1)
  mocked_request.mockImplementation((async (
    _action: string,
    payload?: { after_id?: number; limit?: number },
  ) => {
    const start = payload?.after_id === undefined
      ? 0
      : all_ids.indexOf(payload.after_id) + 1
    return all_ids.slice(start, start + (payload?.limit ?? 0))
  }) as never)

  const progress: number[] = []
  const page_lengths: number[] = []
  const matched_lengths: number[] = []
  const matched_refs: unknown[] = []
  const ids = await scan_bulk_transform_ids({
    filter_groups: [],
    is_cancelled: () => false,
    on_progress: count => progress.push(count),
    on_page: (page_ids, matched_ids) => {
      page_lengths.push(page_ids.length)
      matched_lengths.push(matched_ids.length)
      matched_refs.push(matched_ids)
    },
  })

  expect(ids).toEqual(all_ids)
  expect(progress).toEqual([1000, 2000, 2234])
  expect(page_lengths).toEqual([1000, 1000, 234])
  expect(matched_lengths).toEqual([1000, 2000, 2234])
  expect(matched_refs.every(ref => ref === matched_refs[0])).toBe(true)
  expect(mocked_request).toHaveBeenCalledTimes(3)
  expect(mocked_request.mock.calls[0][1]).toMatchObject({
    sort_by: 'id',
    desc: false,
    limit: 1000,
  })
  expect(mocked_request.mock.calls[1][1]).toMatchObject({
    after_id: 1000,
  })
  expect(mocked_request.mock.calls[2][1]).toMatchObject({
    after_id: 2000,
  })
})

test('forwards steps unchanged to the ID endpoint', async () => {
  const steps = [{
    id: 1,
    kind: 'append' as const,
    tag: { id: 2 as never, name: 'tag/b', attributes: {} },
  }]
  mocked_request.mockResolvedValue([1, 2])

  await scan_bulk_transform_ids({
    filter_groups: [],
    steps,
    is_cancelled: () => false,
  })

  expect(mocked_request.mock.calls[0][0]).toBe('listingItemAdvancedIds')
  expect(mocked_request.mock.calls[0][1]).toMatchObject({ steps })
})

test('plans field steps client-side by loading matching Items', async () => {
  const items = [
    makeItemView({ id: itemID(1), kind: 'author', attributes: {} }),
    makeItemView({ id: itemID(2), kind: 'manga', attributes: {} }),
  ]
  mocked_request.mockImplementation((async (action: string, payload?: unknown) => {
    if (action !== 'getItems') {
      throw new Error(`unexpected action ${action}`)
    }
    const ids = payload as number[]
    return items.filter(item => ids.includes(Number(item.id)))
  }) as never)
  const progress: number[] = []
  const planned = await scan_bulk_transform_planned_ids({
    ids: [itemID(1), itemID(2)],
    steps: [{ id: 1, kind: 'set_kind', value: 'author' }],
    is_cancelled: () => false,
    on_progress: count => progress.push(count),
  })

  expect(planned).toEqual([itemID(2)])
  expect(progress).toEqual([1])
  expect(mocked_request).toHaveBeenCalledTimes(1)
  expect(mocked_request.mock.calls[0][0]).toBe('getItems')
})
