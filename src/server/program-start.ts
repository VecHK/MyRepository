import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'

import { open_v3_repository, type V3Repository } from './repo/repository'

const project_root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

/**
 * Config for the v3 runtime. v3 stores blobs under `storage_path/blobs`, so
 * the legacy FILEPOOL_PATH is intentionally not part of it (still forgiving:
 * an existing .env that also defines FILEPOOL_PATH is accepted).
 */
export type V3ServerConfig = {
  http_port: number
  storage_path: string
}

function read_non_empty(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]
  if (value === undefined || value.trim() === '') {
    throw new Error(`缺少环境变量 ${name}`)
  }
  return value.trim()
}

function read_port(env: NodeJS.ProcessEnv, name: string): number {
  const raw = read_non_empty(env, name)
  if (!/^\d+$/.test(raw)) {
    throw new Error(`环境变量 ${name} 必须是 1-65535 的整数，当前为: ${raw}`)
  }
  const port = Number(raw)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`环境变量 ${name} 必须是 1-65535 的整数，当前为: ${raw}`)
  }
  return port
}

export function create_v3_config(env: NodeJS.ProcessEnv = process.env): V3ServerConfig {
  dotenv.config({
    path: [
      path.join(project_root, '.env.local'),
      path.join(project_root, '.env'),
    ],
  })
  return {
    http_port: read_port(env, 'HTTP_PORT'),
    storage_path: path.resolve(project_root, read_non_empty(env, 'STORAGE_PATH')),
  }
}

export default async function programStart(): Promise<{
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
  const config = create_v3_config()
  const repo = await open_v3_repository(config.storage_path)
  return { repo, config }
}
