import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createBackup, restoreBackup, verifyBackup } from '../backup'
import { load_v3_config } from '../config'

const usage = `用法（输出 JSON）:
  npm run v3:backup -- create --config <yaml> --out <新目录>
  npm run v3:backup -- online --port <本机端口>
  npm run v3:backup -- verify --backup <备份目录>
  npm run v3:backup -- restore --backup <备份目录> --target <空目录>
在线备份固定写入 <storage_path>.backup；恢复仅限离线。`

function requestOnlineBackup(port: number) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('无效的服务端口')
  // A full-volume backup can exceed an HTTP client's default headers timeout.
  return new Promise<unknown>((resolve, reject) => {
    const request = http.request({
      host: '127.0.0.1', port, path: '/backup', method: 'POST',
      headers: { 'X-MyRepository-Backup': 'create', 'Content-Length': 0 },
    }, response => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', chunk => { body += chunk })
      response.on('error', reject)
      response.on('end', () => {
        try {
          const result = JSON.parse(body)
          if (response.statusCode !== 200) throw new Error(result.message ?? `HTTP ${response.statusCode}`)
          resolve(result)
        } catch (error) { reject(error) }
      })
    })
    request.on('error', reject)
    request.end()
  })
}

export async function runBackupCli(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv, allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' }, json: { type: 'boolean' },
      config: { type: 'string' }, out: { type: 'string' }, backup: { type: 'string' },
      port: { type: 'string' }, target: { type: 'string' },
    },
  })
  if (values.help) return usage
  const keys = Object.keys(values).filter(key => key !== 'json').sort().join(',')
  if (positionals.length === 1) {
    switch (positionals[0]) {
      case 'create':
        if (keys === 'config,out' && values.config && values.out) {
          return createBackup(await load_v3_config(values.config), values.out)
        }
        break
      case 'online':
        if (keys === 'port' && values.port) return requestOnlineBackup(Number(values.port))
        break
      case 'verify':
        if (keys === 'backup' && values.backup) return verifyBackup(values.backup)
        break
      case 'restore':
        if (keys === 'backup,target' && values.backup && values.target) {
          return restoreBackup(values.backup, values.target)
        }
    }
  }
  throw new Error(usage)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await runBackupCli(process.argv.slice(2))
    console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
