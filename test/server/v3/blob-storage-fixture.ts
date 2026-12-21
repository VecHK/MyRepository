import fs from 'node:fs/promises'
import path from 'node:path'
import { stringify } from 'yaml'
import type { BlobStorageConfig } from '../../../src/server/blob-store'

/** Default test blob layout: the blob base is inside the storage directory. */
export function test_blob_storage(storage_path: string): BlobStorageConfig {
  return {
    blob_storage_path: path.join(storage_path, 'blobs'),
    blob_storage_locations: {},
  }
}

export function test_blob_path(storage_path: string, blob_id: string): string {
  return path.join(
    storage_path,
    'blobs',
    'source',
    blob_id.slice(0, 2),
    blob_id.slice(2, 4),
    blob_id,
  )
}

export async function write_test_runtime_config(
  directory: string,
  storage_path: string,
  blob_storage: BlobStorageConfig = test_blob_storage(storage_path),
): Promise<string> {
  const config_path = path.join(directory, `runtime-${Math.random().toString(36).slice(2)}.yaml`)
  await fs.writeFile(config_path, stringify({
    http_port: 44998,
    storage_path,
    blob_storage_path: blob_storage.blob_storage_path,
    blob_storage_locations: blob_storage.blob_storage_locations,
  }))
  return config_path
}
