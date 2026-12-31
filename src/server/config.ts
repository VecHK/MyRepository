import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseDocument } from 'yaml'
import { z } from 'zod'

import type { BlobStorageConfig } from './blob-store'
import { is_valid_purpose } from './blob-store'
import type { BlobPackConfig } from './pack/config'

const project_root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

export const DEFAULT_RUNTIME_CONFIG_PATH = path.join(project_root, 'myrepository.local.yaml')

/**
 * Runtime config for the v3 server. Paths are resolved to absolute paths when
 * the config is loaded; the YAML file is the single source for v3 runtime
 * settings (VITE_* build variables still live in .env for Vite).
 */
export type V3ServerConfig = BlobStorageConfig & {
  http_port: number
  storage_path: string
  blob_pack?: BlobPackConfig
}

const config_schema = z.strictObject({
  http_port: z.number().int().min(1).max(65535),
  storage_path: z.string().trim().min(1),
  blob_storage_path: z.string().trim().min(1),
  blob_storage_locations: z.record(z.string(), z.string().trim().min(1)).optional(),
  blob_pack: z.strictObject({
    purposes: z.array(z.string()),
  }).optional(),
})

function format_yaml_errors(text: string, config_path: string): string {
  return `${config_path}: YAML 配置解析失败:\n${text}`
}

/** Parse already-decoded YAML data. Exported for focused config tests. */
export function parse_v3_config(raw: unknown, config_dir: string): V3ServerConfig {
  const parsed = config_schema.parse(raw)
  const locations: Array<[string, string]> = []
  for (const [purpose, location] of Object.entries(parsed.blob_storage_locations ?? {})) {
    if (purpose === 'source') {
      throw new Error('blob_storage_locations 不能配置 source；source 固定在 <blob_storage_path>/source')
    }
    if (!is_valid_purpose(purpose)) {
      throw new Error(`blob_storage_locations 的 purpose 非法: ${JSON.stringify(purpose)}；只能使用小写字母、数字、_、-`)
    }
    locations.push([purpose, path.resolve(config_dir, location)])
  }
  // fromEntries defines own properties even for names such as "__proto__",
  // instead of invoking Object.prototype setters and silently dropping a map.
  const blob_storage_locations: Record<string, string> = Object.fromEntries(locations)
  let blob_pack: BlobPackConfig | undefined
  if (parsed.blob_pack !== undefined) {
    const purposes: string[] = []
    const seen = new Set<string>()
    for (const purpose of parsed.blob_pack.purposes) {
      if (!is_valid_purpose(purpose)) {
        throw new Error(`blob_pack.purposes 的 purpose 非法: ${JSON.stringify(purpose)}；只能使用小写字母、数字、_、-`)
      }
      if (seen.has(purpose)) {
        throw new Error(`blob_pack.purposes 包含重复 purpose: ${JSON.stringify(purpose)}`)
      }
      seen.add(purpose)
      purposes.push(purpose)
    }
    blob_pack = { purposes }
  }

  return {
    http_port: parsed.http_port,
    storage_path: path.resolve(config_dir, parsed.storage_path),
    blob_storage_path: path.resolve(config_dir, parsed.blob_storage_path),
    blob_storage_locations,
    ...(blob_pack === undefined ? {} : { blob_pack }),
  }
}

export async function load_v3_config(config_path: string = DEFAULT_RUNTIME_CONFIG_PATH): Promise<V3ServerConfig> {
  const absolute_config_path = path.resolve(config_path)
  let text: string
  try {
    text = await fs.readFile(absolute_config_path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(
        `找不到配置文件：${absolute_config_path}。请复制 myrepository.sample.yaml 为 myrepository.local.yaml 后修改。`,
        { cause: error },
      )
    }
    throw new Error(`读取服务器配置失败: ${absolute_config_path}: ${error instanceof Error ? error.message : String(error)}`)
  }
  const document = parseDocument(text, { uniqueKeys: true })
  if (document.errors.length > 0) {
    throw new Error(format_yaml_errors(document.errors.map(error => error.message).join('\n'), absolute_config_path))
  }
  return parse_v3_config(document.toJS(), path.dirname(absolute_config_path))
}
