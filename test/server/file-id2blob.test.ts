import { createHash } from 'node:crypto'

import { expect, test } from 'vitest'

import {
  file_id2blob,
  type FileID2BlobResult,
} from '../../src/server/file-id2blob'
import type { V3Repository } from '../../src/server/repo/repository'

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

test('local file import is bounded, preserves input order and reports item failures', async () => {
  let active = 0
  let max_active = 0
  const repo = {
    async import_local_blob(input: { file_path: string; filename: string }) {
      active += 1
      max_active = Math.max(max_active, active)
      try {
        if (input.filename === 'bad.bin') throw new Error('cannot read source')
        await delay(input.filename === 'slow.bin' ? 30 : 5)
        return {
          id: createHash('sha256').update(input.file_path).digest('hex'),
          size: 12,
          mime: 'application/octet-stream',
          width: null,
          height: null,
        }
      } finally {
        active -= 1
      }
    },
  } as unknown as Pick<V3Repository, 'import_local_blob'>

  const inputs = [
    { file_id: 'slow.bin', path: '/source/slow.bin' },
    { file_id: 'bad.bin', path: '/source/bad.bin' },
    { file_id: 'one.bin', path: '/source/one.bin' },
    { file_id: 'two.bin', path: '/source/two.bin' },
    { file_id: 'three.bin', path: '/source/three.bin' },
  ]
  const results = await file_id2blob(repo, inputs, { concurrency: 2 })

  expect(max_active).toBe(2)
  expect(results).toHaveLength(5)
  expect(results[0]).toMatchObject({ result: 'done', file_id: 'slow.bin', path: '/source/slow.bin' })
  expect(results[1]).toEqual({
    result: 'failure',
    cause: 'bad.bin (/source/bad.bin): cannot read source',
  })
  expect(results[2]).toMatchObject({ result: 'done', file_id: 'one.bin', path: '/source/one.bin' })
  expect(results[3]).toMatchObject({ result: 'done', file_id: 'two.bin', path: '/source/two.bin' })
  expect(results[4]).toMatchObject({ result: 'done', file_id: 'three.bin', path: '/source/three.bin' })
  const first = results[0] as Extract<FileID2BlobResult, { result: 'done' }>
  expect(first.blob.id).toMatch(/^\$blob_[0-9a-f]{64}$/)
})

test('empty input is a no-op and invalid concurrency is rejected', async () => {
  const repo = {
    async import_local_blob() {
      throw new Error('must not be called')
    },
  } as unknown as Pick<V3Repository, 'import_local_blob'>

  await expect(file_id2blob(repo, [])).resolves.toEqual([])
  await expect(file_id2blob(repo, [{ file_id: 'a.bin', path: '/a.bin' }], { concurrency: 0 }))
    .rejects.toThrow('本地文件导入并发数必须是正整数')
})
