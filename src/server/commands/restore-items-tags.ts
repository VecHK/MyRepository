import path from 'node:path'
import fs from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

import { checkDirectory, initDirectory } from '../utils/directory'
import {
  getStorageVersion,
  LATEST_VERSION,
  StorageInst,
  type VERSIONS,
} from '../repo/storage/init'
import { PoolStorage } from '../repo/storage/init/v2'
import { parseRawItems, type Item, type Item_raw } from '../core/Item'
import type { Tag } from '../core/Tag'
import { readJSON } from '../utils/json'
import { processingStatus } from '../utils/cli'

export type RestoreResult = {
  restore_path: string
  item_count: number
  tag_count: number
  version: VERSIONS
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function assertRawItems(value: unknown): asserts value is Item_raw[] {
  if (!Array.isArray(value)) {
    throw new Error('items.json 必须是数组')
  }
  for (const [index, raw_item] of value.entries()) {
    if (
      !isRecord(raw_item) ||
      typeof raw_item.id !== 'number' ||
      typeof raw_item.title !== 'string'
    ) {
      throw new Error(`items.json 第 ${index + 1} 条不是有效的 item`)
    }
  }
}

function assertTags(value: unknown): asserts value is Tag[] {
  if (!Array.isArray(value)) {
    throw new Error('tags.json 必须是数组')
  }
  for (const [index, tag] of value.entries()) {
    if (
      !isRecord(tag) ||
      typeof tag.id !== 'number' ||
      typeof tag.name !== 'string'
    ) {
      throw new Error(`tags.json 第 ${index + 1} 条不是有效的 tag`)
    }
  }
}

function assertValidItemDates(items: Item[]) {
  for (const [index, item] of items.entries()) {
    const dates = [
      item.create_date,
      item.update_date,
      ...(item.release_date === null ? [] : [item.release_date]),
    ]
    if (dates.some(date => Number.isNaN(date.getTime()))) {
      throw new Error(`items.json 第 ${index + 1} 条包含无效日期`)
    }
  }
}

// 恢复目标只来自 restore_path 参数；这里刻意不读取 STORAGE_PATH。
export async function restoreItemsAndTags(options: {
  backup_path: string
  restore_path: string
  on_progress?: (message: string) => void
}): Promise<RestoreResult> {
  if (options.restore_path.trim() === '') {
    throw new Error('restore_path 不能为空')
  }

  const backup_path = path.resolve(options.backup_path)
  const restore_path = path.resolve(options.restore_path)
  const on_progress = options.on_progress

  on_progress?.('📥 读取备份文件...')

  const backup_status = await checkDirectory(backup_path)
  if (backup_status !== 'dir') {
    throw new Error(`备份路径不存在或不是目录：${backup_path}`)
  }

  const [items_json, tags_json, version_json] = await Promise.all([
    readJSON<unknown>(path.join(backup_path, 'items.json')),
    readJSON<unknown>(path.join(backup_path, 'tags.json')),
    readJSON<unknown>(path.join(backup_path, 'version.json')),
  ])

  assertRawItems(items_json)
  assertTags(tags_json)

  if (version_json !== LATEST_VERSION) {
    throw new Error(
      `备份版本 v${String(version_json)} 不受支持，当前仅支持 v${LATEST_VERSION}`
    )
  }
  const version = version_json as VERSIONS

  const items = parseRawItems(items_json)
  assertValidItemDates(items)

  const restore_status = await checkDirectory(restore_path)
  if (restore_status === 'is_not_dir') {
    throw new Error(`restore_path 不是目录：${restore_path}`)
  }
  if (restore_status === 'dir') {
    const entries = await fs.readdir(restore_path)
    if (entries.length > 0) {
      throw new Error(`restore_path 必须为空目录：${restore_path}`)
    }
  }

  const restore_parent = path.dirname(restore_path)
  await initDirectory(restore_parent)

  const temp_root = await fs.mkdtemp(
    path.join(restore_parent, '.restore-items-tags-')
  )
  const staging_path = path.join(temp_root, 'storage')
  let target_removed = false
  let renamed = false

  try {
    await StorageInst(staging_path)
    const pool_storage = PoolStorage(staging_path)

    on_progress?.('✍️ 开始写入恢复数据...')

    for (const [index, tag] of tags_json.entries()) {
      await pool_storage.tag.driver.create(tag)
      const count = index + 1
      if (count === 1 || count % 100 === 0 || count === tags_json.length) {
        on_progress?.(`展开 tags (${count}/${tags_json.length})`)
      }
    }
    for (const [index, item] of items.entries()) {
      await pool_storage.item.driver.create(item)
      const count = index + 1
      if (count === 1 || count % 100 === 0 || count === items.length) {
        on_progress?.(`展开 items (${count}/${items.length})`)
      }
    }

    const restored_version = await getStorageVersion(staging_path)
    if (restored_version !== version) {
      throw new Error(
        `恢复后的存储版本 v${restored_version} 与备份版本 v${version} 不一致`
      )
    }

    if (restore_status === 'dir') {
      await fs.rmdir(restore_path)
      target_removed = true
    }

    await fs.rename(staging_path, restore_path)
    renamed = true
    await fs.rm(temp_root, { recursive: true, force: true }).catch(() => undefined)
  } catch (cause) {
    if (target_removed && !renamed) {
      throw new Error(
        `恢复失败，已展开的数据保留在临时目录：${staging_path}`,
        { cause }
      )
    }
    await fs.rm(temp_root, { recursive: true, force: true }).catch(() => undefined)
    throw cause
  }

  return {
    restore_path,
    item_count: items.length,
    tag_count: tags_json.length,
    version,
  }
}

async function main() {
  console.log('↩️ 从备份数据恢复storage')

  const args = process.argv.slice(2).filter(arg => arg !== '--')
  if (args.length !== 2) {
    console.error('用法: npm run restore-items-tags <backup_path> <restore_path>')
    process.exitCode = 1
    return
  }

  const result = await processingStatus(async ({ updateStatus, done }) => {
    const result = await restoreItemsAndTags({
      backup_path: args[0],
      restore_path: args[1],
      on_progress: updateStatus,
    })
    done('✅ 完成')
    return result
  })

  console.log(`已恢复 ${result.item_count} 个 item、${result.tag_count} 个 tag（存储版本 v${result.version}）`)
  console.log(`恢复目录: ${result.restore_path}`)
}

const is_main = (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
)

if (is_main) {
  await main().catch((error: unknown) => {
    console.error('❌ 恢复失败')
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
