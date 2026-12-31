import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { load_v3_config } from '../config'
import {
  import_repo_archive,
  import_repo_archives,
  type RepoImportBatchReport,
  type RepoImportReport,
} from '../archive'

const USAGE = `用法:
  node --loader ts-node/esm src/server/commands/import-repo.ts <archive.repo.tar> [archive2.repo.tar ...] --storage <dir> [--config <yaml>] [--json]
  node --loader ts-node/esm src/server/commands/import-repo.ts <archive.repo.tar> [storage_path] [--config <yaml>] [--json]

将 MyRepository v2 的 *.repo.tar 归档导入 v3 storage。
- 多个归档一起导入时必须用 --storage 指定目标；位置参数全部视为归档路径
- 单归档旧用法：第二个位置参数可作 storage 路径；storage 省略时使用 YAML 配置的 storage_path
- blob 位置和 purpose 映射始终来自 YAML 配置中的 blob_storage_path / blob_storage_locations
- 目标不存在/为空目录时新建 v3 storage；目标已是 v3 storage 时追加合并（不会原地覆盖）
- 多个归档按 id 合并：Item source_id 必须全局唯一；Tag 必须一致（重复的 all-tags 会跳过）；blob 按内容 hash 去重
- 导入在临时 staging 完成并校验后再切换；失败时目标保持不变
- v1 归档会被明确拒绝；--json 只输出机器可读的 JSON 报告`

export type ImportRepoCliArgs = {
  archive_paths: string[]
  storage_path: string | null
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

export function parse_import_repo_cli_args(argv: readonly string[]): ImportRepoCliArgs {
  const positionals: string[] = []
  let storage_path: string | null = null
  let config_path: string | null = null
  let json = false
  let help = false
  let end_of_options = false

  const set_storage = (value: string) => {
    if (storage_path !== null) {
      throw new Error('--storage 只能指定一次')
    }
    if (value === '') {
      throw new Error('--storage 不能为空')
    }
    storage_path = value
  }

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!
    if (end_of_options) {
      positionals.push(arg)
      continue
    }
    if (arg === '--') {
      end_of_options = true
      continue
    }
    if (arg === '--help' || arg === '-h') {
      help = true
      continue
    }
    if (arg === '--json') {
      json = true
      continue
    }
    if (arg === '--config') {
      const value = argv[index + 1]
      if (value === undefined || value === '') throw new Error('--config 缺少参数')
      if (config_path !== null) throw new Error('--config 只能指定一次')
      config_path = value
      index += 1
      continue
    }
    if (arg.startsWith('--config=')) {
      if (config_path !== null) throw new Error('--config 只能指定一次')
      config_path = arg.slice('--config='.length)
      if (config_path === '') throw new Error('--config 缺少参数')
      continue
    }
    if (arg === '--storage') {
      const value = argv[index + 1]
      if (value === undefined) {
        throw new Error('--storage 缺少参数')
      }
      index += 1
      set_storage(value)
      continue
    }
    if (arg.startsWith('--storage=')) {
      set_storage(arg.slice('--storage='.length))
      continue
    }
    if (arg.startsWith('-') && arg !== '-') {
      throw new Error(`未知选项: ${arg}`)
    }
    positionals.push(arg)
  }

  if (positionals.some(value => value === '')) {
    throw new Error('归档/storage 路径不能为空')
  }

  if (storage_path !== null) {
    // With an explicit --storage, every positional argument is an archive.
    return { archive_paths: positionals, storage_path, config_path, json, help }
  }
  if (positionals.length === 0) {
    return { archive_paths: [], storage_path: null, config_path, json, help }
  }
  if (positionals.length === 1) {
    return { archive_paths: [positionals[0]!], storage_path: null, config_path, json, help }
  }
  if (positionals.length === 2) {
    if (positionals[1]!.toLowerCase().endsWith('.repo.tar')) {
      throw new Error(
        '检测到多个归档；多个归档必须使用 --storage 指定目标 storage',
      )
    }
    // Preserve the original single-archive + positional-storage usage.
    return {
      archive_paths: [positionals[0]!],
      storage_path: positionals[1]!,
      config_path,
      json,
      help,
    }
  }
  throw new Error(
    '多个归档必须使用 --storage 指定目标 storage（无 --storage 时至多接受 <archive> [storage_path]）',
  )
}

export function format_import_report(report: RepoImportReport): string {
  const lines = [
    `导入完成（${report.mode === 'append' ? '追加到现有 v3 storage' : '新建 v3 storage'}）。`,
    `  归档: ${report.archive_path}`,
    `  目标: ${report.storage_path}`,
    `  Item: ${report.item_count}（entity ${report.items_by_role.entity}，image ${report.items_by_role.image}，file ${report.items_by_role.file}）`,
    `  Tag: ${report.tag_count}（新增 ${report.new_tag_count}），item_tags: ${report.item_tag_count}`,
    `  文件: ${report.archive_file_count} 个 → ${report.blob_count} 个 blob（${report.blob_bytes} 字节，去重 ${report.deduped_file_count} 个；新增 ${report.new_blob_count} 个 / ${report.new_blob_bytes} 字节）`,
    `  cover 引用: ${report.cover_reference_count}，book_texture 改写: ${report.book_texture_item_count} 个 Item / ${report.book_texture_file_ref_count} 个引用`,
    `  storage 总计: items ${report.storage_counts.items}，tags ${report.storage_counts.tags}，item_tags ${report.storage_counts.item_tags}，blobs ${report.storage_counts.blobs}`,
    `  耗时: ${report.duration_ms} ms`,
  ]
  for (const warning of report.warnings) {
    lines.push(`  警告: ${warning}`)
  }
  if (report.unreferenced_files.length > 0) {
    lines.push(`  未被引用的文件: ${report.unreferenced_files.join(', ')}`)
  }
  return lines.join('\n')
}

export function format_import_batch_report(report: RepoImportBatchReport): string {
  const lines = [
    `批量导入完成（${report.archive_count} 个归档，${report.mode === 'append' ? '追加到现有 v3 storage' : '新建 v3 storage'}）。`,
    `  目标: ${report.storage_path}`,
    `  Item: ${report.item_count}（entity ${report.items_by_role.entity}，image ${report.items_by_role.image}，file ${report.items_by_role.file}），item_tags: ${report.item_tag_count}`,
    `  Tag: 归档中 ${report.tag_count} 个（新增 ${report.new_tag_count}）`,
    `  文件: ${report.archive_file_count} 个 → ${report.blob_count} 个 blob（${report.blob_bytes} 字节，去重 ${report.deduped_file_count} 个；新增 ${report.new_blob_count} 个 / ${report.new_blob_bytes} 字节）`,
    `  cover 引用: ${report.cover_reference_count}，book_texture 改写: ${report.book_texture_item_count} 个 Item / ${report.book_texture_file_ref_count} 个引用`,
    `  storage 总计: items ${report.storage_counts.items}，tags ${report.storage_counts.tags}，item_tags ${report.storage_counts.item_tags}，blobs ${report.storage_counts.blobs}`,
    '  归档:',
  ]
  for (const archive of report.archives) {
    lines.push(
      `    - root Item(id=${archive.root_item_id})，items ${archive.item_count}，` +
        `files ${archive.archive_file_count}，blobs ${archive.blob_count}：${archive.archive_path}`,
    )
  }
  for (const warning of report.warnings) {
    lines.push(`  警告: ${warning}`)
  }
  if (report.unreferenced_files.length > 0) {
    lines.push(`  未被引用的文件: ${report.unreferenced_files.join(', ')}`)
  }
  lines.push(`  耗时: ${report.duration_ms} ms`)
  return lines.join('\n')
}

function write_report(
  io: CliIo,
  report: RepoImportReport | RepoImportBatchReport,
  json: boolean,
): void {
  if (json) {
    io.stdout(`${JSON.stringify(report, null, 2)}\n`)
    return
  }
  if ('archives' in report) {
    io.stdout(`${format_import_batch_report(report)}\n`)
  } else {
    io.stdout(`${format_import_report(report)}\n`)
  }
}

export async function run_import_repo_cli(
  argv: readonly string[],
  io: CliIo = DEFAULT_IO,
): Promise<number> {
  let args: ImportRepoCliArgs
  try {
    args = parse_import_repo_cli_args(argv)
  } catch (error) {
    io.stderr(`参数错误: ${error instanceof Error ? error.message : String(error)}\n${USAGE}\n`)
    return 2
  }

  if (args.help) {
    io.stdout(`${USAGE}\n`)
    return 0
  }
  if (args.archive_paths.length === 0) {
    io.stderr(`缺少归档路径\n${USAGE}\n`)
    return 2
  }

  let config
  try {
    config = await load_v3_config(args.config_path ?? undefined)
  } catch (error) {
    io.stderr(
      `读取服务器配置失败: ` +
        `${error instanceof Error ? error.message : String(error)}\n${USAGE}\n`,
    )
    return 2
  }
  const storage_path = args.storage_path ?? config.storage_path

  const log = args.json ? undefined : (message: string) => io.stdout(`${message}\n`)
  try {
    if (args.archive_paths.length === 1) {
      const report = await import_repo_archive({
        archive_path: args.archive_paths[0]!,
        storage_path,
        log,
        blob_storage: config,
        blob_pack: config.blob_pack,
      })
      write_report(io, report, args.json)
    } else {
      const report = await import_repo_archives({
        archive_paths: args.archive_paths,
        storage_path,
        log,
        blob_storage: config,
        blob_pack: config.blob_pack,
      })
      write_report(io, report, args.json)
    }
    return 0
  } catch (error) {
    io.stderr(`导入失败: ${error instanceof Error ? error.message : String(error)}\n`)
    return 1
  }
}

const entry_path = process.argv[1]
if (
  entry_path !== undefined
  && path.resolve(entry_path) === fileURLToPath(import.meta.url)
) {
  const exit_code = await run_import_repo_cli(process.argv.slice(2))
  if (exit_code !== 0) {
    process.exitCode = exit_code
  }
}
