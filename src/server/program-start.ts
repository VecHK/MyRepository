import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { load_v3_config, type V3ServerConfig } from './config'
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
  // The same locked startup path is used by non-HTTP repository callers.
  const repo = await open_v3_repository(config.storage_path, config, image_service, config.blob_pack)
  return { repo, config }
}
