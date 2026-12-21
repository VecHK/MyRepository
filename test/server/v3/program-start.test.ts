import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, test } from 'vitest'

import { create_v3_config } from '../../../src/server/program-start'

describe('v3 program-start', () => {
  test('resolves STORAGE_PATH relative to the repository root', () => {
    const repo_root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
    const config = create_v3_config({
      HTTP_PORT: '45001',
      STORAGE_PATH: './storage-test',
    })

    expect(config.http_port).toBe(45001)
    expect(config.storage_path).toBe(path.join(repo_root, 'storage-test'))
  })
})
