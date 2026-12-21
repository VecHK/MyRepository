import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { load_v3_config } from '../config'
import { migrate_v3_blob_layout, type BlobLayoutMigrationReport } from '../storage-migration'

const USAGE = `用法:
  npm run v3:migrate-blob-layout -- [--config <myrepository.yaml>] [--json]

将旧 storage v3 的 blob 布局迁移到当前 YAML 配置：
- 旧位置: <storage_path>/blobs/<aa>/<bb>/<id>
- 新位置: <blob_storage_path>/source/<aa>/<bb>/<id>
- 复制并校验所有 blob 后，才把 version.json 改为 4；失败时仍保持 v3。
- 迁移完成后才删除旧的 hash 分片文件。`

export type MigrateBlobLayoutCliArgs = {
  config_path: string | null
  json: boolean
  help: boolean
}

type CliIo = {
  stdout: (text: string) => void
  stderr: (text: string) => void
}

const DEFAULT_IO: CliIo = {
  stdout: text => { process.stdout.write(text) },
  stderr: text => { process.stderr.write(text) },
}

export function parse_migrate_blob_layout_cli_args(argv: readonly string[]): MigrateBlobLayoutCliArgs {
  let config_path: string | null = null
  let json = false
  let help = false
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!
    if (arg === '--help' || arg === '-h') help = true
    else if (arg === '--json') json = true
    else if (arg === '--config') {
      const value = argv[index + 1]
      if (value === undefined || value === '') throw new Error('--config 缺少参数')
      if (config_path !== null) throw new Error('--config 只能指定一次')
      config_path = value
      index += 1
    } else {
      throw new Error(`未知参数: ${arg}`)
    }
  }
  return { config_path, json, help }
}

export function format_blob_layout_migration_report(report: BlobLayoutMigrationReport): string {
  const lines = [
    'blob 布局迁移完成（storage v3 → v4）。',
    `  storage: ${report.storage_path}`,
    `  blob source: ${report.source_root}`,
    `  blob: ${report.blob_count}（复制 ${report.copied_count}，已存在 ${report.already_present_count}）`,
    `  旧 blob 文件: 删除 ${report.old_file_removed_count}`,
  ]
  for (const warning of report.warnings) lines.push(`  警告: ${warning}`)
  return lines.join('\n')
}

export async function run_migrate_blob_layout_cli(
  argv: readonly string[],
  io: CliIo = DEFAULT_IO,
): Promise<number> {
  let args: MigrateBlobLayoutCliArgs
  try {
    args = parse_migrate_blob_layout_cli_args(argv)
  } catch (error) {
    io.stderr(`参数错误: ${error instanceof Error ? error.message : String(error)}\n${USAGE}\n`)
    return 2
  }
  if (args.help) {
    io.stdout(`${USAGE}\n`)
    return 0
  }

  try {
    const config_path = args.config_path === null ? undefined : path.resolve(args.config_path)
    const config = await load_v3_config(config_path)
    const report = await migrate_v3_blob_layout({
      storage_path: config.storage_path,
      blob_storage: config,
    })
    if (args.json) io.stdout(`${JSON.stringify(report, null, 2)}\n`)
    else io.stdout(`${format_blob_layout_migration_report(report)}\n`)
    return 0
  } catch (error) {
    io.stderr(`迁移失败: ${error instanceof Error ? error.message : String(error)}\n`)
    return 1
  }
}

const entry_path = process.argv[1]
if (
  entry_path !== undefined
  && path.resolve(entry_path) === fileURLToPath(import.meta.url)
) {
  const exit_code = await run_migrate_blob_layout_cli(process.argv.slice(2))
  if (exit_code !== 0) process.exitCode = exit_code
}
