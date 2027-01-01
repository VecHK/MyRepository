import fsp from 'node:fs/promises'
import path from 'node:path'

import type { V3Repository } from '../repo/repository'
import { signature_of } from './files'

export type PackInventoryFile = {
  pack_id: string
  purpose: string
  registered: boolean
  present: boolean
  size: number
  signature: string
  issue: string | null
}

export type PackInventoryEntry = {
  location_id: number
  pack_id: string
  blob_id: string
  purpose: string
  record_length: number
  payload_length: number
  issue: string | null
}

type PackRow = { id: string; purpose: string; create_date: number }

const PACK_FILE_NAME = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.pack$/

async function inspect_pack(repo: V3Repository, row: PackRow): Promise<PackInventoryFile> {
  const inventory: PackInventoryFile = {
    pack_id: row.id,
    purpose: row.purpose,
    registered: true,
    present: false,
    size: 0,
    signature: '',
    issue: null,
  }
  await repo.blobs.pack.assert_registered_pack_healthy(row.id, {
    operation: 'scan',
    require_layout: true,
  })
  const file_path = repo.blobs.pack.pack_path(row.id)
  let info
  try {
    info = await fsp.stat(file_path, { bigint: true })
  } catch (error) {
    throw repo.blob_health.block({
      kind: 'pack-missing',
      message: 'Pack 文件缺失',
      operation: 'scan',
      pack_id: row.id,
      purpose: row.purpose,
      path: file_path,
      cause: error instanceof Error ? error.message : String(error),
    })
  }
  if (!info.isFile()) {
    throw repo.blob_health.block({
      kind: 'pack-unreadable',
      message: 'Pack 路径不是普通文件',
      operation: 'scan',
      pack_id: row.id,
      purpose: row.purpose,
      path: file_path,
    })
  }
  inventory.present = true
  inventory.size = Number(info.size)
  inventory.signature = signature_of(info)
  return inventory
}

const INVENTORY_ENTRIES_SQL = `
  SELECT e.id AS location_id, e.pack_id, e.blob_id, p.purpose, e.record_length, e.payload_length,
    CASE WHEN b.id IS NULL THEN 'Blob 未登记' END AS issue
  FROM blob_pack_entries e
  JOIN blob_packs p ON p.id = e.pack_id
  LEFT JOIN blobs b ON b.id = e.blob_id`

async function unregistered_pack_files(repo: V3Repository, known: ReadonlySet<string>): Promise<PackInventoryFile[]> {
  const files: PackInventoryFile[] = []
  const seen = new Set<string>()
  for (const location of await repo.blob_store.read_locations()) {
    const directory = path.join(location.root, '.packs')
    let entries
    try {
      entries = await fsp.readdir(directory, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue
      const match = entry.name.match(PACK_FILE_NAME)
      if (match === null) continue
      const pack_id = match[1]!
      if (known.has(pack_id) || seen.has(pack_id)) continue
      if (repo.blobs.pack.is_creating_pack(pack_id)) continue
      if (repo.db.prepare('SELECT 1 FROM blob_packs WHERE id = ?').get(pack_id) !== undefined) continue
      seen.add(pack_id)
      const info = await fsp.stat(path.join(directory, entry.name), { bigint: true }).catch(() => null)
      if (info === null || !info.isFile()) continue
      files.push({
        pack_id,
        purpose: location.purpose,
        registered: false,
        present: true,
        size: Number(info.size),
        signature: signature_of(info),
        issue: '未登记 Pack',
      })
    }
  }
  return files
}

async function collect_pack_files(repo: V3Repository): Promise<PackInventoryFile[]> {
  const packs = repo.db.prepare('SELECT id, purpose, create_date FROM blob_packs ORDER BY id').all() as PackRow[]
  const files: PackInventoryFile[] = []
  for (const pack of packs) {
    files.push(await inspect_pack(repo, pack))
  }
  return files.concat(await unregistered_pack_files(repo, new Set(packs.map(pack => pack.id))))
}

// Capture before the first filesystem await. Later uploads must not become
// candidates in this generation, even when they use an existing Pack.
// scanFiles owns the temp table and drops it on success, failure or abort.
export async function snapshot_pack_inventory(repo: V3Repository): Promise<PackInventoryFile[]> {
  repo.db.exec(`CREATE TEMP TABLE gc_pack_entries AS ${INVENTORY_ENTRIES_SQL}`)
  return collect_pack_files(repo)
}

/** Array-returning API for explicit callers; GC keeps the same snapshot in SQLite. */
export async function collect_pack_inventory(repo: V3Repository): Promise<{
  files: PackInventoryFile[]
  entries: PackInventoryEntry[]
}> {
  const entries = repo.db.prepare(`${INVENTORY_ENTRIES_SQL} ORDER BY e.pack_id, e.record_offset`)
    .all() as PackInventoryEntry[]
  return { files: await collect_pack_files(repo), entries }
}
