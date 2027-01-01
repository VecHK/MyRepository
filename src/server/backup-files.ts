import { createHash } from 'node:crypto'
import { constants, createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { is_path_inside } from './blob-store'

export const MARKER = '.myrepository-blob-block.json'
const checksum = z.string().regex(/^[a-f0-9]{64}$/)
const entry = z.strictObject({
  path: z.string(),
  size: z.int().nonnegative(),
  sha256: checksum,
})
export type BackupFile = z.infer<typeof entry>
export const manifestSchema = z.strictObject({
  format: z.literal('myrepository-backup-1'),
  created_at: z.iso.datetime(),
  storage_version: z.union([z.literal(3), z.literal(4)]),
  schema_version: z.int().positive(),
  directories: z.array(z.string()),
  files: z.array(entry),
  parts: z.array(checksum),
})
export type Manifest = z.infer<typeof manifestSchema>

// Avoid a single JSON string (and several copies of it) for millions of
// loose files. Only the final partial page is inline in manifest.json.
const PAGE_SIZE = 2048
const partName = (i: number) => `manifest.${i}.json`

export async function appendFileEntry(root: string, manifest: Manifest, file: BackupFile) {
  manifest.files.push(file)
  if (manifest.files.length < PAGE_SIZE) return
  const page = JSON.stringify(manifest.files)
  await writeNew(path.join(root, partName(manifest.parts.length)), page)
  manifest.parts.push(createHash('sha256').update(page).digest('hex'))
  manifest.files.length = 0
}

/** Private temporary SQLite file; only verified filenames are used for I/O. */
export class BackupIndex {
  private readonly db = new DatabaseSync('')
  constructor() {
    this.db.exec(`PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;
      CREATE TABLE files(path TEXT PRIMARY KEY, size INTEGER, sha256 TEXT);
      CREATE TABLE loose(hash TEXT PRIMARY KEY, size INTEGER) WITHOUT ROWID;
      BEGIN`)
  }
  private readonly statements = new Map<string, ReturnType<DatabaseSync['prepare']>>()
  private query(sql: string) {
    let stmt = this.statements.get(sql)
    if (!stmt) { stmt = this.db.prepare(sql); this.statements.set(sql, stmt) }
    return stmt
  }
  add(file: BackupFile) {
    this.query('INSERT INTO files VALUES(?,?,?)').run(file.path, file.size, file.sha256)
  }
  get(name: string) {
    return this.query('SELECT * FROM files WHERE path=?').get(name) as BackupFile | undefined
  }
  values() {
    return this.db.prepare('SELECT * FROM files ORDER BY rowid').iterate() as Iterable<BackupFile>
  }
  totals() {
    return this.db.prepare('SELECT count(*) files, coalesce(sum(size),0) bytes FROM files').get() as {
      files: number; bytes: number
    }
  }
  addLoose(hash: string, size: number) {
    this.query('INSERT OR IGNORE INTO loose VALUES(?,?)').run(hash, size)
  }
  looseSize(hash: string) {
    return this.query('SELECT size FROM loose WHERE hash=?').get(hash)?.size
  }
  close() { this.db.close() }
}

export async function exists(file: string) {
  try { return await fs.lstat(file) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

async function canonical(file: string): Promise<string> {
  if (await exists(file)) return fs.realpath(file)
  return path.join(await canonical(path.dirname(file)), path.basename(file))
}

export async function assertSeparate(destination: string, sources: string[]) {
  const target = await canonical(path.resolve(destination))
  for (const source of sources) {
    const root = await canonical(path.resolve(source))
    if (is_path_inside(root, target) || is_path_inside(target, root)) {
      throw new Error(`备份与存储路径不能重叠: ${destination}, ${source}`)
    }
  }
}

export async function writeNew(file: string, text: string) {
  await fs.writeFile(file, text, { flag: 'wx', mode: 0o600, flush: true })
}

/** Stream once, hashing the bytes actually copied; never buffer an entire Pack. */
export async function transfer(source: string, destination?: string) {
  const info = await fs.lstat(source)
  if (!info.isFile()) throw new Error(`不是普通文件: ${source}`)
  const hash = createHash('sha256')
  let size = 0
  const handle = await fs.open(source, constants.O_RDONLY | constants.O_NOFOLLOW)
  const reader = handle.createReadStream({ highWaterMark: 1024 * 1024 })
  const meter = new Transform({
    transform(chunk: Buffer, _, done) {
      size += chunk.byteLength
      hash.update(chunk)
      done(null, destination ? chunk : undefined)
    },
  })
  if (destination) {
    await pipeline(reader, meter, createWriteStream(destination, { flags: 'wx', mode: 0o600, flush: true }))
  } else {
    await pipeline(reader, meter)
  }
  if (size !== info.size) throw new Error(`复制期间文件大小发生变化: ${source}`)
  return { size, sha256: hash.digest('hex') }
}

export function checkFile(expected: BackupFile, actual: Omit<BackupFile, 'path'>) {
  if (expected.size !== actual.size || expected.sha256 !== actual.sha256) {
    throw new Error(`备份文件大小或 SHA-256 不符: ${expected.path}`)
  }
}

// Paths in manifests are POSIX relative names. Verify by enumerating *actual*
// files, never opening a path supplied by an unverified manifest.
export async function* walk(root: string, prefix = ''): AsyncGenerator<{ name: string; directory: boolean }> {
  const dir = path.join(root, prefix)
  if (!(await fs.lstat(dir)).isDirectory()) throw new Error(`不是普通目录: ${dir}`)
  for await (const item of await fs.opendir(dir)) {
    if (/[\\:\x00-\x1f]/.test(item.name) || !(item.isFile() || item.isDirectory())) {
      throw new Error(`不支持符号链接、特殊文件或非法路径: ${path.join(dir, item.name)}`)
    }
    const name = path.posix.join(prefix, item.name)
    yield { name, directory: item.isDirectory() }
    if (item.isDirectory()) yield* walk(root, name)
  }
}

export async function writeManifest(root: string, manifest: Manifest) {
  const text = JSON.stringify(manifest, null, 2) + '\n'
  await writeNew(path.join(root, 'manifest.json'), text)
  await writeNew(path.join(root, 'manifest.sha256'), createHash('sha256').update(text).digest('hex') + '\n')
}

export async function verifyManifest(root: string, index: BackupIndex): Promise<Manifest> {
  const read = async (name: string) => {
    const file = path.join(root, name)
    if (!(await exists(file))?.isFile()) throw new Error(`缺少备份清单：${name}`)
    return fs.readFile(file)
  }
  const text = await read('manifest.json')
  const expected = (await read('manifest.sha256')).toString()
  if (createHash('sha256').update(text).digest('hex') !== expected.trim()) throw new Error('清单 SHA-256 不符')
  const manifest = manifestSchema.parse(JSON.parse(text.toString()))
  const controls = new Set(['manifest.json', 'manifest.sha256'])
  for (const [i, digest] of manifest.parts.entries()) {
    const name = partName(i)
    controls.add(name)
    const page = await read(name)
    if (createHash('sha256').update(page).digest('hex') !== digest) throw new Error(`清单分片 SHA-256 不符：${name}`)
    for (const file of z.array(entry).length(PAGE_SIZE).parse(JSON.parse(page.toString()))) index.add(file)
  }
  for (const file of manifest.files) index.add(file)
  const dirs = new Set(manifest.directories)
  if (dirs.size !== manifest.directories.length) throw new Error('备份目录重复')
  let checked = 0
  for await (const { name, directory } of walk(root)) {
    if (path.posix.basename(name) === 'LOCK') throw new Error('备份中不能包含 LOCK')
    if (directory) {
      if (!dirs.delete(name)) throw new Error(`备份含清单外目录：${name}`)
    } else if (!controls.has(name)) {
      const file = index.get(name)
      if (!file) throw new Error(`备份含清单外文件：${name}`)
      checkFile(file, await transfer(path.join(root, name)))
      checked++
    }
  }
  if (checked !== index.totals().files || dirs.size) throw new Error('备份文件或目录缺失')
  return manifest
}
