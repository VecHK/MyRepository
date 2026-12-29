import type { FileID } from '../../../server/core/File'
import { fileId2Url, requestAction } from '../../api/action'
import type { V2MigrationMarker, V2MigrationSource } from './migration'

/** The actual v2_storage API used by the migration dialog. */
export function create_v2_migration_source(): V2MigrationSource & V2MigrationMarker {
  return {
    load_items: ids => requestAction('getItems', ids),
    load_tag: tag_id => requestAction('getTag', { tag_id }),
    async load_file(file_id: FileID): Promise<Blob> {
      const response = await fetch(fileId2Url(file_id))
      if (!response.ok) {
        throw new Error(`读取 v2 文件 ${file_id} 失败 (HTTP ${response.status})`)
      }
      return response.blob()
    },
    fileid2path: file_ids => requestAction('fileid2path', file_ids),
    get_or_create_tag: name => requestAction('getTagIfNoexistsWillCreateIt', name),
    async lock() {
      await requestAction('lock')
    },
    get_items: ids => requestAction('getItems', ids),
    async update_in_lock(id, tags) {
      await requestAction('updateInLock', { id, data: { tags } })
    },
    async unlock() {
      await requestAction('unlock')
    },
  }
}
