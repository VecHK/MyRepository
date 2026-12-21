import path from 'path'
import { Config } from './index'

function readNonEmpty(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]
  if (value === undefined || value.trim() === '') {
    throw new Error(`缺少环境变量 ${name}`)
  }
  return value.trim()
}

function readPort(env: NodeJS.ProcessEnv, name: string): number {
  const raw = readNonEmpty(env, name)
  if (!/^\d+$/.test(raw)) {
    throw new Error(`环境变量 ${name} 必须是 1-65535 的整数，当前为: ${raw}`)
  }
  const port = Number(raw)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`环境变量 ${name} 必须是 1-65535 的整数，当前为: ${raw}`)
  }
  return port
}

export function parseConfig(env: NodeJS.ProcessEnv, base_dir: string): Config {
  return {
    http_port: readPort(env, 'HTTP_PORT'),
    storage_path: path.resolve(base_dir, readNonEmpty(env, 'STORAGE_PATH')),
    filepool_path: path.resolve(base_dir, readNonEmpty(env, 'FILEPOOL_PATH')),
  }
}
