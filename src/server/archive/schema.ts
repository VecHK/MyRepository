import { z } from 'zod'
import { ITEM_ALIAS_PATTERN } from '../../shared/item'
import {
  REPO_EXPORT_FORMAT,
  REPO_EXPORT_VERSION,
} from '../../shared/repo-export'
import { RepoArchiveError } from './errors'
import { is_safe_file_pool_path } from './path-safety'

export const REPO_ARCHIVE_FORMAT = REPO_EXPORT_FORMAT
/** Current wire version. Legacy v2 has no portable Item identities. */
export const REPO_ARCHIVE_VERSION = REPO_EXPORT_VERSION

export const ARCHIVE_ITEM_ROLES = ['entity', 'image', 'file'] as const

/** Mirrors the v3 SQLite `kind` CHECK exactly. */
export const ARCHIVE_KIND_PATTERN = /^[a-z][a-z0-9._-]{0,63}$/

export const archive_datetime_schema = z.iso.datetime({ offset: true })

export const archive_attributes_schema = z.record(z.string(), z.json())

export const archive_file_pool_path_schema = z.string().refine(
  is_safe_file_pool_path,
  '必须是 file_pool/<安全文件名> 形式的路径',
)

export const repo_archive_tag_schema = z.strictObject({
  source_id: z.number().int().positive(),
  name: z.string().min(1),
  attributes: archive_attributes_schema,
})

export const repo_archive_item_schema = z.strictObject({
  key: z.string().min(1),
  source_id: z.number().int().positive(),
  role: z.enum(ARCHIVE_ITEM_ROLES),
  kind: z.string().regex(ARCHIVE_KIND_PATTERN, 'kind 必须是小写 slug（1–64 个字符）').nullable(),
  title: z.string(),
  attributes: archive_attributes_schema,
  tags: z.array(z.string().min(1)),
  children: z.array(z.string().min(1)),
  file: archive_file_pool_path_schema.nullable(),
  cover: archive_file_pool_path_schema.nullable(),
  cover_width: z.number().nonnegative(),
  cover_height: z.number().nonnegative(),
  release_date: archive_datetime_schema.nullable(),
  create_date: archive_datetime_schema,
  update_date: archive_datetime_schema,
})

const structure_v2 = z.strictObject({
  format: z.literal(REPO_ARCHIVE_FORMAT),
  version: z.literal(2),
  exported_at: archive_datetime_schema,
  root: z.string().min(1),
  items: z.array(repo_archive_item_schema),
  tags: z.array(repo_archive_tag_schema),
})

const identity = {
  global_id: z.uuidv4().toLowerCase(),
  alias: z.string().regex(ITEM_ALIAS_PATTERN, 'alias 格式非法')
    .refine(value => !value.startsWith('sys/'), 'sys/ 为系统保留 alias').nullable(),
}
const structure_v3 = structure_v2.extend({
  version: z.literal(REPO_ARCHIVE_VERSION),
  items: z.array(repo_archive_item_schema.extend(identity)),
  tags: z.array(repo_archive_tag_schema.extend(identity)),
})
export const repo_archive_structure_schema = z.discriminatedUnion('version', [structure_v2, structure_v3])

export type RepoArchiveItemV2 = z.infer<typeof repo_archive_item_schema>
export type RepoArchiveTagV2 = z.infer<typeof repo_archive_tag_schema>
export type RepoArchiveStructureV2 = z.infer<typeof structure_v2>
export type RepoArchiveStructureV3 = z.infer<typeof structure_v3>
export type RepoArchiveItemV3 = RepoArchiveStructureV3['items'][number]
export type RepoArchiveTagV3 = RepoArchiveStructureV3['tags'][number]
export type RepoArchiveStructure = z.infer<typeof repo_archive_structure_schema>
export type RepoArchiveItem = RepoArchiveStructure['items'][number]
export type RepoArchiveTag = RepoArchiveStructure['tags'][number]

function format_zod_path(path: readonly PropertyKey[]): string {
  if (path.length === 0) {
    return '(root)'
  }
  return path.map(part => {
    if (typeof part === 'number') {
      return `[${part}]`
    }
    return String(part)
  }).join('.').replace(/\.\[/g, '[')
}

export function format_repo_archive_issues(error: z.ZodError): string[] {
  return error.issues.map(issue => (
    `${format_zod_path(issue.path)}: ${issue.message}`
  ))
}

/**
 * Validate the parsed JSON of `structure.json`.
 *
 * The version/format check happens before the Zod parse so users get a clear
 * "unsupported version" error instead of a field-level Zod error.
 */
export function parse_repo_archive_structure(raw: RepoArchiveStructureV2): RepoArchiveStructureV2
export function parse_repo_archive_structure(raw: RepoArchiveStructureV3): RepoArchiveStructureV3
export function parse_repo_archive_structure(raw: unknown): RepoArchiveStructure
export function parse_repo_archive_structure(raw: unknown): RepoArchiveStructure {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new RepoArchiveError(
      'invalid_schema',
      'structure.json 顶层必须是一个 JSON 对象',
    )
  }
  const record = raw as Record<string, unknown>

  if (record.format !== REPO_ARCHIVE_FORMAT) {
    throw new RepoArchiveError(
      'invalid_schema',
      `structure.json 的 format 必须是 ${JSON.stringify(REPO_ARCHIVE_FORMAT)}，` +
        `实际为 ${JSON.stringify(record.format)}`,
    )
  }
  if (record.version !== 2 && record.version !== REPO_ARCHIVE_VERSION) {
    if (record.version === 1) {
      throw new RepoArchiveError(
        'unsupported_version',
        '不支持的归档版本 v1：导入器只支持 v2/v3 归档（v1 缺少 role/kind 与 Tag source_id），' +
          '请用更新后的 MyRepository 重新导出',
      )
    }
    throw new RepoArchiveError(
      'unsupported_version',
      `不支持的归档版本 ${JSON.stringify(record.version)}：只支持 v2/v${REPO_ARCHIVE_VERSION}`,
    )
  }

  const parsed = repo_archive_structure_schema.safeParse(raw)
  if (!parsed.success) {
    throw new RepoArchiveError(
      'invalid_schema',
      `structure.json 不符合 v${record.version} 归档结构`,
      format_repo_archive_issues(parsed.error),
    )
  }
  return parsed.data
}
