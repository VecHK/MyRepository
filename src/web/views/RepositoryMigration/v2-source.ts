import type { FileID } from '../../../server/core/File'
import { fileId2Url, requestAction } from '../../api/action'
import type { V2MigrationSource } from './migration'

/** The actual v2_storage read API used by the migration dialog. */
export function create_v2_migration_source(): V2MigrationSource {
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
  }
}
