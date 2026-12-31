import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { load_v3_config, type V3ServerConfig } from './config'
import {
  assert_blob_storage_locations_available,
  assert_no_blob_location_conflicts,
  prepare_blob_storage,
} from './blob-store'
import { open_v3_repository, type V3Repository } from './repo/repository'
import type { ImageService } from './image-processing/types'

const project_root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

export type { V3ServerConfig }

export default async function programStart(
  config_path: string | undefined,
  image_service: ImageService,
): Promise<{
  repo: V3Repository
  config: V3ServerConfig
}> {
  try {
    const pkg = JSON.parse(
      await readFile(path.join(project_root, 'package.json'), 'utf8'),
    ) as { version?: string }
    console.log(`MyRepository ver${pkg.version ?? 'unknown'}`)
  } catch {
    // Version banner is informational only.
  }
  const config = await load_v3_config(config_path)
  // Check before opening/migrating metadata. Prepare the blob base only after
  // storage initialization: with the default layout blob_storage_path lives
  // inside storage_path, and creating it first would make a fresh storage
  // directory look non-empty to open_v3_storage().
  assert_no_blob_location_conflicts(config)
  await assert_blob_storage_locations_available(config)
  const repo = await open_v3_repository(config.storage_path, config, image_service, config.blob_pack)
  await prepare_blob_storage(config)
  return { repo, config }
}
