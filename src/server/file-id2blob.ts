import { availableParallelism } from 'node:os'

import { formatBlobId } from '../shared/blob-id'
import type { BlobMeta } from '../shared/item'
import type { V3Repository } from './repo/repository'

/** Upper bound for one FileID2Blob request. */
export const FILE_ID2BLOB_BATCH_MAX_SIZE = 64

export type FileID2BlobInput = {
  file_id: string
  path: string
}

export type FileID2BlobResult =
  | { result: 'done'; file_id: string; path: string; blob: BlobMeta }
  | { result: 'failure'; cause: string }

export type FileID2BlobOptions = {
  concurrency?: number
}

function error_message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Import local source files into the content-addressed Blob store. Results
 * preserve input order; a per-file failure includes its FileID and path in
 * `cause` so callers can identify and stop the migration batch.
 */
export async function file_id2blob(
  repo: Pick<V3Repository, 'import_local_blob'>,
  inputs: readonly FileID2BlobInput[],
  options: FileID2BlobOptions = {},
): Promise<FileID2BlobResult[]> {
  if (inputs.length === 0) return []
  const concurrency = options.concurrency
    ?? Math.min(inputs.length, availableParallelism())
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new RangeError('本地文件导入并发数必须是正整数')
  }

  const results = new Array<FileID2BlobResult>(inputs.length)
  let next_index = 0
  async function worker(): Promise<void> {
    for (;;) {
      const index = next_index
      next_index += 1
      if (index >= inputs.length) return
      const input = inputs[index]!
      try {
        const meta = await repo.import_local_blob({
          file_path: input.path,
          filename: input.file_id,
        })
        results[index] = {
          result: 'done',
          file_id: input.file_id,
          path: input.path,
          blob: { ...meta, id: formatBlobId(meta.id) },
        }
      } catch (error) {
        results[index] = {
          result: 'failure',
          cause: `${input.file_id} (${input.path}): ${error_message(error)}`,
        }
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, inputs.length) }, () => worker()),
  )
  return results
}
