import path from 'node:path'
import fs from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

import { checkDirectory, initDirectory } from '../utils/directory'
import { StorageInst, type VERSIONS } from '../repo/storage/init'
import { PoolStorage } from '../repo/storage/init/v2'
import { toRawItem, type Item_raw } from '../core/Item'
import { saveJSON } from '../utils/json'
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

export async function backupItemsAndTags(options: {
  storage_path: string
  save_path: string
  now?: Date
}): Promise<BackupResult> {
  if (options.save_path.trim() === '') {
    throw new Error('save_path 不能为空')
  }

  const storage_path = path.resolve(options.storage_path)
  const save_path = path.resolve(options.save_path)
  const now = options.now ?? new Date()

  const storage_status = await checkDirectory(storage_path)
  if (storage_status !== 'dir') {
    throw new Error(`存储库路径不存在或不是目录：${storage_path}`)
  }

  const storage = await StorageInst(storage_path)
  const pool_storage = PoolStorage(storage_path)
  const [items, tags] = await Promise.all([
    pool_storage.item.readAll(),
    pool_storage.tag.readAll(),
  ])

  const raw_items = items
    .map(item => toRawItem(item))
    .sort((a, b) => a.id - b.id)
  const sorted_tags = [...tags].sort((a, b) => a.id - b.id)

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
    await Promise.all([
      saveJSON<Item_raw[]>(path.join(backup_path, 'items.json'), raw_items),
      saveJSON(path.join(backup_path, 'tags.json'), sorted_tags),
      saveJSON<VERSIONS>(path.join(backup_path, 'version.json'), storage.storage_version),
    ])
  } catch (cause) {
    await fs.rm(backup_path, { recursive: true, force: true }).catch(() => undefined)
    throw cause
  }

  return {
    backup_path,
    item_count: raw_items.length,
    tag_count: sorted_tags.length,
    version: storage.storage_version,
  }
}

async function main() {
  const args = process.argv.slice(2).filter(arg => arg !== '--')
  if (args.length !== 1) {
    console.error('用法: npm run backup-items-tags <save_path>')
    process.exitCode = 1
    return
  }

  const config = createConfig()
  const result = await backupItemsAndTags({
    storage_path: config.storage_path,
    save_path: args[0],
  })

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
