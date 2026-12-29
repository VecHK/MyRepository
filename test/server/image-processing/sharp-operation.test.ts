import { expect, test } from 'vitest'

import { create_reporting_sharp_operation_runner } from '../../../src/server/utils/sharp-operation'

test('reports overlapping Sharp calls and balances the count after success and failure', async () => {
  const reports: number[] = []
  const run = create_reporting_sharp_operation_runner(active => reports.push(active))

  let release!: () => void
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  const first = run(async () => {
    await gate
    return 'first'
  })
  const second = run(async () => 'second')

  expect(reports).toEqual([1, 2])
  await expect(second).resolves.toBe('second')
  expect(reports).toEqual([1, 2, 1])

  release()
  await expect(first).resolves.toBe('first')
  expect(reports).toEqual([1, 2, 1, 0])

  await expect(run(async () => {
    throw new Error('pipeline failed')
  })).rejects.toThrow('pipeline failed')
  expect(reports.slice(-2)).toEqual([1, 0])
})
