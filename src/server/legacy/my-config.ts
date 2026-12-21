import path from 'path'
import { fileURLToPath } from 'url'
import dotenv from 'dotenv'
import type { Config } from './config'
import { parseConfig } from './config/env'

const project_root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

dotenv.config({
  path: [
    path.join(project_root, '.env.local'),
    path.join(project_root, '.env'),
  ],
})

export function createConfig(): Config {
  return parseConfig(process.env, project_root)
}
