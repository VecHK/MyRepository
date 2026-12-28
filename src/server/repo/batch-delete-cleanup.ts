import type { FileID } from '../core/File'
import {
  collectReferencedFileIds,
  deleteItemRecursive,
  getItemWithChildrenIDs,
} from '../core/ItemPool'
import type { ItemID } from '../core/Item'
import type { RepositoryInstance } from '../init/repository'
import type { DeletedFilesReport } from './file-pool'

export type DeleteItemsWithFileCleanupResult = {
  message: 'done'
  deleted_ids: ItemID[]
  file_cleanup: DeletedFilesReport
}

function normalize_root_ids(payload: unknown): ItemID[] {
  if (!Array.isArray(payload)) {
    throw new Error('批量删除的 root_ids 必须是 ItemID 数组')
  }
  const ids = new Set<ItemID>()
  for (const value of payload) {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
      throw new Error(`批量删除包含非法 ItemID: ${String(value)}`)
    }
    ids.add(value as ItemID)
  }
  return [...ids]
}

/**
 * Delete several top-level Item trees as one pool operation, wait until their
 * storage writes finish, then remove only the files those trees released.
 */
export async function delete_items_recursive_with_file_cleanup(
  repo: RepositoryInstance,
  payload: unknown,
): Promise<DeleteItemsWithFileCleanupResult> {
  const root_ids = normalize_root_ids(payload)
  if (root_ids.length === 0) {
    return {
      message: 'done',
      deleted_ids: [],
      file_cleanup: { removed: 0, missing: 0, failed: [] },
    }
  }
  if (repo.file_cleanup_state.active) {
    throw new Error('repository is cleaning deleted files')
  }

  const [itemPool, itemOp, , , waitForPendingStorage] = repo.itempool_op
  const initial_pool = itemPool()
  const deleted_ids = [...new Set(root_ids.flatMap(root_id => (
    getItemWithChildrenIDs(initial_pool, root_id)
  )))]
  const referenced_before = new Set(collectReferencedFileIds(initial_pool))

  repo.file_cleanup_state.active = true
  try {
    itemOp(pool => root_ids.reduce(
      (current, root_id) => deleteItemRecursive(current, root_id),
      pool,
    ))

    try {
      await waitForPendingStorage()
    } catch (error) {
      throw new Error(
        '批量删除的 Item 持久化失败，未清理任何文件: ' +
        (error instanceof Error ? error.message : String(error)),
        { cause: error },
      )
    }

    const referenced_after = new Set(collectReferencedFileIds(itemPool()))
    const released_file_ids = [...referenced_before]
      .filter(file_id => !referenced_after.has(file_id)) as FileID[]
    const file_cleanup = await repo.file_pool.deleteFilesByIds(released_file_ids)

    return { message: 'done', deleted_ids, file_cleanup }
  } finally {
    repo.file_cleanup_state.active = false
  }
}
