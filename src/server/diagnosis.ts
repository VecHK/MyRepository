import type { V3Repository } from './repo/repository'
import { V3_STORAGE_VERSION } from './schema'

export default async function diagnosis(
  repo: V3Repository,
  continueCallback: () => void | Promise<void>,
): Promise<void> {
  process.stdout.write('\n')

  console.log('---------- repository info ----------')
  console.log('storage path:', repo.storage_path)
  console.log(`storage format: v3 family (storage version ${V3_STORAGE_VERSION}; SQLite + blobs)`)

  let item_count: number | null = null
  let tag_count: number | null = null
  try {
    const status = await repo.get_server_status()
    item_count = status.item_count
    tag_count = status.tag_count
  } catch (error) {
    console.error('读取 repository 统计失败:', error)
  }
  console.log('Items count:', item_count ?? 'unknown')
  console.log('Tags count:', tag_count ?? 'unknown')

  process.stdout.write('\n')

  await continueCallback()
}
