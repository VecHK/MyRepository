import path from 'node:path'
import fs from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

import { checkDirectory, initDirectory } from '../utils/directory'
import type { Config } from '../config'
import { initRepositoryInstance, type RepositoryInstance } from '../init/repository'
import { toRawItem } from '../core/Item'
import { saveJSONStream } from '../utils/json'
import type { VERSIONS } from '../repo/storage/init'
import { createConfig } from '../my-config'

export type BackupResult = {
  backup_path: string
  item_count: number
  tag_count: number
  version: VERSIONS
}

export function formatBackupDirName(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return [
    'repository_bak-',
    String(date.getFullYear()),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('')
}

export async function loadRepositoryForBackup(
  config: Config,
): Promise<RepositoryInstance> {
  const storage_status = await checkDirectory(config.storage_path)
  if (storage_status !== 'dir') {
    throw new Error(`存储库路径不存在或不是目录：${config.storage_path}`)
  }
  return initRepositoryInstance(config, false)
}

export async function backupItemsAndTags(options: {
  repo: RepositoryInstance
  save_path: string
  now?: Date
  on_progress?: (message: string) => void
}): Promise<BackupResult> {
  if (options.save_path.trim() === '') {
    throw new Error('save_path 不能为空')
  }

  const save_path = path.resolve(options.save_path)
  const now = options.now ?? new Date()
  const repo = options.repo

  const raw_items = [...repo.itempool_op[0]().map.values()]
    .map(item => toRawItem(item))
    .sort((a, b) => a.id - b.id)
  const sorted_tags = [...repo.tagpool_op[0]().map.values()]
    .sort((a, b) => a.id - b.id)

  await initDirectory(save_path)

  const backup_path = path.join(save_path, formatBackupDirName(now))
  try {
    await fs.mkdir(backup_path)
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error(`备份目录已存在：${backup_path}`)
    }
    throw cause
  }

  try {
    options.on_progress?.('写入 items.json...')
    await saveJSONStream(path.join(backup_path, 'items.json'), raw_items)

    options.on_progress?.('写入 tags.json...')
    await saveJSONStream(path.join(backup_path, 'tags.json'), sorted_tags)

    options.on_progress?.('写入 version.json...')
    await saveJSONStream(
      path.join(backup_path, 'version.json'),
      repo.storage.storage_version,
    )
  } catch (cause) {
    await fs.rm(backup_path, { recursive: true, force: true }).catch(() => undefined)
    throw cause
  }

  return {
    backup_path,
    item_count: raw_items.length,
    tag_count: sorted_tags.length,
    version: repo.storage.storage_version,
  }
}

async function main() {
  console.log('📦 备份items&tags')

  const args = process.argv.slice(2).filter(arg => arg !== '--')
  if (args.length !== 1) {
    console.error('用法: npm run backup-items-tags <save_path>')
    process.exitCode = 1
    return
  }

  const config = createConfig()
  const repo = await loadRepositoryForBackup(config)

  console.log('✍️ 开始写入备份文件...')
  const result = await backupItemsAndTags({
    repo,
    save_path: args[0],
    on_progress: message => console.log(message),
  })
  console.log('✅ 完成')

  console.log(`源存储库: ${config.storage_path}`)
  console.log(`已备份 ${result.item_count} 个 item、${result.tag_count} 个 tag（存储版本 v${result.version}）`)
  console.log(`备份目录: ${result.backup_path}`)
}

const is_main = (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
)

if (is_main) {
  await main().catch((error: unknown) => {
    console.error('❌ 备份失败')
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
