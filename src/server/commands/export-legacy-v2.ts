import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createConfig } from '../legacy/my-config'
import {
  export_legacy_v2_archives,
  type LegacyV2ExportReport,
} from '../archive/export-legacy-v2'

const USAGE = `用法: node --loader ts-node/esm src/server/commands/export-legacy-v2.ts [legacy_storage_path] [out_dir] [--storage <dir>] [--filepool <dir>] [--out <dir>] [--root <item_id>] [--json]

读取旧 MyRepository v2 的 item-pool / tag-pool / files，生成 archive-v2 *.repo.tar。
- 默认每个 parent=null 的顶层 Root 生成一个 <标题>.repo.tar；--root 只导出选中 Item 的顶层 Root 树
- legacy_storage_path / --storage 省略时使用配置的 STORAGE_PATH
- --filepool 省略时：显式给了 storage 则用 <storage>/files，否则用配置的 FILEPOOL_PATH
- out_dir 必填，可用第二个位置参数或 --out；目录不存在会创建
- --root <ItemID>：不给则导出全部顶层 Root；给非 root 时会沿 parent 链找顶层祖先
- --json：只输出机器可读的 JSON 报告`

export type ExportLegacyV2CliArgs = {
  storage_path: string | null
  filepool_path: string | null
  out_dir: string | null
  root_id: number | null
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

function read_option_value(argv: readonly string[], index: number, name: string): string {
  const value = argv[index + 1]
  if (value === undefined) {
    throw new Error(`${name} 缺少参数`)
  }
  if (value === '') {
    throw new Error(`${name} 不能为空`)
  }
  return value
}

function parse_root_id(value: string): number {
  if (!/^\d+$/.test(value)) {
    throw new Error(`--root 必须是正整数 ItemID，实际为: ${JSON.stringify(value)}`)
  }
  const root_id = Number(value)
  if (!Number.isSafeInteger(root_id) || root_id <= 0) {
    throw new Error(`--root 必须是正整数 ItemID，实际为: ${JSON.stringify(value)}`)
  }
  return root_id
}

export function parse_export_legacy_cli_args(
  argv: readonly string[],
): ExportLegacyV2CliArgs {
  let storage_path: string | null = null
  let filepool_path: string | null = null
  let out_dir: string | null = null
  let root_id: number | null = null
  let json = false
  let help = false
  let end_of_options = false
  const positionals: string[] = []

  const set_once = (
    current: string | null,
    next: string,
    name: string,
  ): string => {
    if (current !== null) {
      throw new Error(`${name} 只能指定一次`)
    }
    if (next === '') {
      throw new Error(`${name} 不能为空`)
    }
    return next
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
    if (arg === '--storage') {
      storage_path = set_once(
        storage_path,
        read_option_value(argv, index, '--storage'),
        '--storage',
      )
      index += 1
      continue
    }
    if (arg.startsWith('--storage=')) {
      storage_path = set_once(storage_path, arg.slice('--storage='.length), '--storage')
      continue
    }
    if (arg === '--filepool') {
      filepool_path = set_once(
        filepool_path,
        read_option_value(argv, index, '--filepool'),
        '--filepool',
      )
      index += 1
      continue
    }
    if (arg.startsWith('--filepool=')) {
      filepool_path = set_once(filepool_path, arg.slice('--filepool='.length), '--filepool')
      continue
    }
    if (arg === '--out' || arg === '-o') {
      out_dir = set_once(out_dir, read_option_value(argv, index, arg), arg)
      index += 1
      continue
    }
    if (arg.startsWith('--out=')) {
      out_dir = set_once(out_dir, arg.slice('--out='.length), '--out')
      continue
    }
    if (arg === '--root') {
      if (root_id !== null) {
        throw new Error('--root 只能指定一次')
      }
      root_id = parse_root_id(read_option_value(argv, index, '--root'))
      index += 1
      continue
    }
    if (arg.startsWith('--root=')) {
      if (root_id !== null) {
        throw new Error('--root 只能指定一次')
      }
      root_id = parse_root_id(arg.slice('--root='.length))
      continue
    }
    if (arg.startsWith('-') && arg !== '-') {
      throw new Error(`未知选项: ${arg}`)
    }
    positionals.push(arg)
  }

  if (positionals.length > 2) {
    throw new Error(`多余的参数: ${JSON.stringify(positionals.slice(2))}`)
  }
  if (storage_path === null && positionals[0] !== undefined) {
    storage_path = set_once(null, positionals[0], 'legacy storage 路径')
  } else if (storage_path !== null && positionals[0] !== undefined) {
    throw new Error('legacy storage 路径不能同时通过位置参数和 --storage 指定')
  }
  if (out_dir === null && positionals[1] !== undefined) {
    out_dir = set_once(null, positionals[1], '输出目录')
  } else if (out_dir !== null && positionals[1] !== undefined) {
    throw new Error('输出目录不能同时通过位置参数和 --out 指定')
  }

  return {
    storage_path,
    filepool_path,
    out_dir,
    root_id,
    json,
    help,
  }
}

export function format_export_legacy_report(report: LegacyV2ExportReport): string {
  const lines = [
    '导出完成。',
    `  legacy storage: ${report.storage_path}`,
    `  legacy file_pool: ${report.filepool_path}`,
    `  输出目录: ${report.out_dir}`,
    `  Item: ${report.legacy_item_count}，Tag: ${report.legacy_tag_count}（全部 Tag 写入每个归档）`,
    `  归档: ${report.archive_count} 个`,
  ]
  for (const archive of report.archives) {
    const kind = archive.root_kind === null ? '' : `/${archive.root_kind}`
    lines.push(
      `  - ${archive.archive_filename}  ` +
        `[root Item(id=${archive.root_id}) ${archive.root_role}${kind}，` +
        `items ${archive.item_count}，files ${archive.file_count}，${archive.byte_size} bytes]`,
    )
  }
  for (const warning of report.warnings) {
    lines.push(`  警告: ${warning}`)
  }
  lines.push(`  耗时: ${report.duration_ms} ms`)
  return lines.join('\n')
}

export async function run_export_legacy_cli(
  argv: readonly string[],
  io: CliIo = DEFAULT_IO,
): Promise<number> {
  let args: ExportLegacyV2CliArgs
  try {
    args = parse_export_legacy_cli_args(argv)
  } catch (error) {
    io.stderr(
      `参数错误: ${error instanceof Error ? error.message : String(error)}\n${USAGE}\n`,
    )
    return 2
  }

  if (args.help) {
    io.stdout(`${USAGE}\n`)
    return 0
  }
  if (args.out_dir === null) {
    io.stderr(`缺少输出目录（out_dir 或 --out）\n${USAGE}\n`)
    return 2
  }

  let storage_path = args.storage_path
  let filepool_path = args.filepool_path
  let config: ReturnType<typeof createConfig> | null = null
  try {
    if (storage_path === null) {
      config = createConfig()
      storage_path = config.storage_path
    }
    if (filepool_path === null) {
      filepool_path = config === null
        ? path.join(storage_path, 'files')
        : config.filepool_path
    }
  } catch (error) {
    io.stderr(
      `没有指定 legacy storage/filepool，且读取配置失败: ` +
        `${error instanceof Error ? error.message : String(error)}\n${USAGE}\n`,
    )
    return 2
  }

  try {
    const report = await export_legacy_v2_archives({
      storage_path,
      filepool_path,
      out_dir: args.out_dir,
      root_id: args.root_id ?? undefined,
      log: args.json ? undefined : message => io.stdout(`${message}\n`),
    })
    if (args.json) {
      io.stdout(`${JSON.stringify(report, null, 2)}\n`)
    } else {
      io.stdout(`${format_export_legacy_report(report)}\n`)
    }
    return 0
  } catch (error) {
    io.stderr(`导出失败: ${error instanceof Error ? error.message : String(error)}\n`)
    return 1
  }
}

const entry_path = process.argv[1]
if (
  entry_path !== undefined
  && path.resolve(entry_path) === fileURLToPath(import.meta.url)
) {
  const exit_code = await run_export_legacy_cli(process.argv.slice(2))
  if (exit_code !== 0) {
    process.exitCode = exit_code
  }
}
