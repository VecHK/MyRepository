import { afterEach, expect, test, vi } from 'vitest'
import { itemID } from '../../src/shared/item'
import { buildBasePath, parseAppRoute } from '../../src/web/app-routes'
import { buildServerFilterGroups } from '../../src/web/views/ListingBar/filter-data'
import { indexTree } from '../../src/web/views/Documents/tree'
import { discardDeleted, getDraft } from '../../src/web/views/Documents/drafts'

const action = vi.hoisted(() => vi.fn())
vi.mock('../../src/web/api/action', () => ({ requestAction: action }))

test('document deep links are positive item IDs', () => {
  const parsed = parseAppRoute('/document/7/', '')
  expect(parsed.kind).toBe('route')
  if (parsed.kind === 'route') {
    expect(parsed.route.base).toEqual({ kind: 'document', item_id: 7 })
    expect(buildBasePath(parsed.route.base)).toBe('/document/7')
  }
  expect(parseAppRoute('/document/0', '').kind).toBe('invalid')
  expect(parseAppRoute('/document/7/gallery-items/1', '').kind).toBe('invalid')
})

test('document sidebar sorts siblings, disambiguates by ID and validates moves', () => {
  const [root, a, b, c, d] = [1, 2, 3, 4, 5].map(itemID)
  const tree = indexTree({ root_id: root, nodes: [
    { role: 'doc', id: b, parent_id: root, title: 'notitle' },
    { role: 'dir', id: c, parent_id: root, title: 'AAA' },
    { role: 'doc', id: a, parent_id: root, title: 'notitle' },
    { role: 'dir', id: d, parent_id: c, title: 'sub' },
  ] })
  expect(tree.children.get(root)?.map(node => node.id)).toEqual([c, a, b])
  expect(tree.path(d).map(node => node.id)).toEqual([c, d])
  expect(tree.canMove(c, d)).toBe(false)
  expect(tree.canMove(a, b)).toBe(false)
  expect(tree.canMove(b, c)).toBe(true)
  expect(tree.canMove(d, root)).toBe(true)
})

test('saved full text conditions keep inversion and skip whitespace', () => {
  const rule = { type: 'full_text', id: 7, init_value: { logic: 'and', invert: false, input: ' ' } } as const
  expect(buildServerFilterGroups({}, [rule])[0].rules).toEqual([])
  const value = { input: '项目 计划', invert: true, logic: 'and' } as const
  expect(buildServerFilterGroups({ 7: value }, [rule])[0].rules).toEqual([{ ...value, name: 'full_text' }])
})

const id = itemID(42)
afterEach(() => {
  discardDeleted([id])
  action.mockReset()
  vi.useRealTimers()
})

test('a pending save survives switching and sends the latest edit with the next revision', async () => {
  vi.useFakeTimers()
  const first = Promise.withResolvers<{ revision: string }>()
  action.mockResolvedValueOnce({ content: '', revision: 'start' })
    .mockReturnValueOnce(first.promise).mockResolvedValueOnce({ revision: 'last' })
  const draft = getDraft(id)
  const detach = draft.attach()
  await vi.advanceTimersByTimeAsync(0)
  draft.setComposing(true)
  draft.edit('拼')
  await vi.advanceTimersByTimeAsync(550)
  expect(action).toHaveBeenCalledTimes(1)
  draft.setComposing(false)
  await vi.advanceTimersByTimeAsync(500)
  draft.edit('拼音')
  detach()
  expect(getDraft(id)).toBe(draft)
  const close = draft.attach()
  expect(action).toHaveBeenCalledTimes(2)
  first.resolve({ revision: 'next' })
  await vi.advanceTimersByTimeAsync(0)
  expect(action).toHaveBeenLastCalledWith('updateItemText', { item_id: id, content: '拼音', revision: 'next' })
  expect(draft.store.getState().status).toBe('saved')
  close()
  expect(getDraft(id)).not.toBe(draft)
})

test('retry keeps the draft and uses its original revision', async () => {
  action.mockResolvedValueOnce({ content: 'before', revision: 'base' }).mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ revision: 'next' })
  const draft = getDraft(id)
  const close = draft.attach()
  await Promise.resolve()
  draft.edit('after')
  await draft.flush()
  expect(draft.store.getState()).toEqual({ content: 'after', status: 'failed' })
  await draft.flush()
  expect(action).toHaveBeenLastCalledWith('updateItemText', { item_id: id, content: 'after', revision: 'base' })
  expect(draft.pending).toBe(false)
  close()
})
