import type { Attributes } from './attributes'
import { formatBlobId, isBlobId } from './blob-id'
import type { ItemID } from './item'

export const REPO_EXPORT_FORMAT = 'myrepository-repo'
export const REPO_EXPORT_VERSION = 2
export const REPO_EXPORT_STRUCTURE_PATH = 'structure.json'
export const REPO_EXPORT_FILE_POOL_DIR = 'file_pool'

export type RepoExportTag = {
  source_id: number
  name: string
  attributes: Attributes
}

export type RepoExportItem = {
  key: string
  source_id: ItemID
  role: 'entity' | 'image' | 'file'
  kind: string | null
  title: string
  attributes: Attributes
  tags: string[]
  children: string[]
  file: string | null
  cover: string | null
  cover_width: number
  cover_height: number
  release_date: string | null
  create_date: string
  update_date: string
}

export type RepoExportStructure = {
  format: typeof REPO_EXPORT_FORMAT
  version: typeof REPO_EXPORT_VERSION
  exported_at: string
  root: string
  items: RepoExportItem[]
  tags: RepoExportTag[]
}

export function repo_export_file_path(file_id: string): string {
  if (file_id === '' || file_id.includes('/') || file_id.includes('\\')) {
    throw new Error(`FileID 包含非法路径: ${file_id}`)
  }
  return `${REPO_EXPORT_FILE_POOL_DIR}/${isBlobId(file_id) ? formatBlobId(file_id) : file_id}`
}
