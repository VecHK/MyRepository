import path from 'node:path'
import fs from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { Conveyor } from 'vait'

import { checkDirectory, initDirectory } from '../utils/directory'
import {
  getStorageVersion,
  LATEST_VERSION,
  StorageInst,
  type VERSIONS,
} from '../repo/storage/init'
import { PoolStorage } from '../repo/storage/init/v2'
import { parseRawItem, type Item, type Item_raw } from '../core/Item'
import type { Tag } from '../core/Tag'
import { forEachJSONArrayItem, readJSON } from '../utils/json'
import { processingStatus } from '../utils/cli'

export type RestoreResult = {
  restore_path: string
  item_count: number
  tag_count: number
  version: VERSIONS
}

export const RESTORE_WRITE_CONCURRENCY = 500
const RESTORE_PROGRESS_LOG_INTERVAL = 100

type RestoreWriteTask =
  | { kind: 'tag'; tag: Tag }
  | { kind: 'item'; item: Item }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function assertRawItem(value: unknown, index: number): asserts value is Item_raw {
  if (
    !isRecord(value) ||
    typeof value.id !== 'number' ||
    typeof value.title !== 'string'
  ) {
    throw new Error(`items.json 第 ${index + 1} 条不是有效的 item`)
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

function assertValidItemDates(item: Item, index: number) {
  const dates = [
    item.create_date,
    item.update_date,
    ...(item.release_date === null ? [] : [item.release_date]),
  ]
  if (dates.some(date => Number.isNaN(date.getTime()))) {
    throw new Error(`items.json 第 ${index + 1} 条包含无效日期`)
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

  const items_path = path.join(backup_path, 'items.json')
  const [tags_json, version_json] = await Promise.all([
    readJSON<unknown>(path.join(backup_path, 'tags.json')),
    readJSON<unknown>(path.join(backup_path, 'version.json')),
  ])

  assertTags(tags_json)

  if (version_json !== LATEST_VERSION) {
    throw new Error(
      `备份版本 v${String(version_json)} 不受支持，当前仅支持 v${LATEST_VERSION}`
    )
  }
  const version = version_json as VERSIONS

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
  let item_count = 0
  const active_writes = new Set<Promise<void>>()
  let has_write_error = false
  let first_write_error: unknown

  try {
    await StorageInst(staging_path)
    const pool_storage = PoolStorage(staging_path)

    on_progress?.('✍️ 开始写入恢复数据...')

    let written_tag_count = 0
    let written_item_count = 0

    const conveyor = Conveyor<RestoreWriteTask, void>(async task => {
      if (task.kind === 'tag') {
        await pool_storage.tag.driver.create(task.tag)
      } else {
        await pool_storage.item.driver.create(task.item)
      }
    })
    conveyor.setCapacity(RESTORE_WRITE_CONCURRENCY)

    const record_write_error = (error: unknown) => {
      if (!has_write_error) {
        has_write_error = true
        first_write_error = error
      }
    }

    const enqueue_write = (task: RestoreWriteTask) => {
      const sent = conveyor.send(task)
      const completion = sent.getResult().then(result => {
        if (result.scene !== 'done') {
          record_write_error(result.scene === 'processor_failure'
            ? result.error
            : new Error(`restore write task is ${result.scene}`))
          return
        }

        if (task.kind === 'tag') {
          written_tag_count += 1
          const count = written_tag_count
          if (count === 1 || count % RESTORE_PROGRESS_LOG_INTERVAL === 0 || count === tags_json.length) {
            on_progress?.(`展开 tags (${count}/${tags_json.length})`)
          }
        } else {
          written_item_count += 1
          const count = written_item_count
          if (count % RESTORE_PROGRESS_LOG_INTERVAL === 0) {
            on_progress?.(`展开 items (${count})`)
          }
        }
      }).catch(error => {
        record_write_error(error)
      })
      active_writes.add(completion)
      void completion.then(() => {
        active_writes.delete(completion)
      })
    }

    const wait_for_write_slot = async () => {
      if (has_write_error) {
        throw first_write_error
      }
      while (active_writes.size >= RESTORE_WRITE_CONCURRENCY) {
        await Promise.race(active_writes)
        if (has_write_error) {
          throw first_write_error
        }
      }
    }

    for (const tag of tags_json) {
      await wait_for_write_slot()
      enqueue_write({ kind: 'tag', tag })
    }

    item_count = await forEachJSONArrayItem<Item_raw>(
      items_path,
      async (raw_item, index) => {
        assertRawItem(raw_item, index)
        const item = parseRawItem(raw_item)
        assertValidItemDates(item, index)

        await wait_for_write_slot()
        enqueue_write({ kind: 'item', item })
      },
    )

    await Promise.all(active_writes)
    if (has_write_error) {
      throw first_write_error
    }
    if (written_item_count !== item_count) {
      throw new Error(
        `恢复未完成：应写入 ${item_count} 个 item，实际成功写入 ${written_item_count} 个`
      )
    }
    if (item_count > 0) {
      on_progress?.(`展开 items (${item_count}/${item_count})`)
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
    await Promise.all(active_writes)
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
    item_count,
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
