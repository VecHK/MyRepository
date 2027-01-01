import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { load_v3_config } from '../config'
import { V3_SCHEMA_VERSION, V3_STORAGE_VERSION } from '../schema'
import { assert_existing_v3_database_file, open_v3_storage, read_v3_version } from '../storage'
import { acquireStorageLock } from '../storage-lock'

const USAGE = `npm run v3:migrate-schema -- --config <yaml> [--apply]
默认仅报告版本；请停服、验证冷备份可恢复后再用 --apply 执行单向升级。`

export async function migrateSchema(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: {
    config: { type: 'string' }, apply: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  } })
  if (values.help) return USAGE
  if (!values.config) throw new Error(USAGE)
  const config = await load_v3_config(values.config)
  const storage = config.storage_path
  const lock = await acquireStorageLock(storage, config, 'migrate-schema')
  try {
    if (read_v3_version(storage) !== V3_STORAGE_VERSION) throw new Error('仅支持 Storage v4，请检查版本与配置')
    const check = new DatabaseSync(assert_existing_v3_database_file(storage), { readOnly: true })
    let current: number
    try { current = Number(check.prepare('PRAGMA user_version').get()!.user_version) }
    finally { check.close() }
    if (!values.apply) return `SQLite v${current}，程序目标 v${V3_SCHEMA_VERSION}（未修改数据库）`
    const db = open_v3_storage(storage, { migrate: true })
    try {
      return `SQLite v${current} → v${db.prepare('PRAGMA user_version').get()!.user_version}`
    } finally { db.close() }
  } finally { lock.release() }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(await migrateSchema(process.argv.slice(2))) }
  catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
