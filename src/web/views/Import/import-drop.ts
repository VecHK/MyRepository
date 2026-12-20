import type { ItemID } from 'server/core/Item'

import { getImportMediaKind } from './import-media-type'

export type ImportDroppedFile = {
  file: File
  relative_path: string
}

export type ImportDropSource = {
  kind: 'file' | 'folder'
  name: string
  files: ImportDroppedFile[]
}

export type ImportDropPayload = {
  point: { x: number; y: number }
  sources: ImportDropSource[]
  option_id: ItemID | null
}

type EntryItem = DataTransferItem & {
  webkitGetAsEntry?: () => FileSystemEntry | null
}

function skipped_name(name: string): boolean {
  return name.startsWith('.') || name === 'Thumbs.db'
}

function read_directory_entries(
  directory: FileSystemDirectoryEntry,
): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    const reader = directory.createReader()
    const entries: FileSystemEntry[] = []
    function read_more() {
      reader.readEntries(batch => {
        if (batch.length === 0) {
          resolve(entries)
          return
        }
        entries.push(...batch)
        read_more()
      }, reject)
    }
    read_more()
  })
}

function read_entry_file(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => {
    entry.file(resolve, reject)
  })
}

async function collect_files(entry: FileSystemEntry): Promise<ImportDroppedFile[]> {
  if (entry.isFile) {
    const file = await read_entry_file(entry as FileSystemFileEntry)
    return [{
      file,
      relative_path: entry.fullPath.replace(/^\/+/, ''),
    }]
  }
  const entries = await read_directory_entries(entry as FileSystemDirectoryEntry)
  const groups = await Promise.all(entries.map(child => (
    child.name.length > 0 && !skipped_name(child.name)
      ? collect_files(child)
      : Promise.resolve([])
  )))
  return groups.flat()
}

async function collect_entry(entry: FileSystemEntry): Promise<ImportDropSource | null> {
  if (entry.isFile) {
    const file = await read_entry_file(entry as FileSystemFileEntry)
    return {
      kind: 'file',
      name: file.name,
      files: [{ file, relative_path: file.name }],
    }
  }
  if (entry.isDirectory) {
    const files = await collect_files(entry)
    files.sort((a, b) => a.relative_path.localeCompare(b.relative_path))
    return {
      kind: 'folder',
      name: entry.name,
      files,
    }
  }
  return null
}

export async function collect_import_drop(
  data_transfer: DataTransfer,
  point: { x: number; y: number },
  option_id: ItemID | null = null,
): Promise<ImportDropPayload> {
  const entry_items = Array.from(data_transfer.items ?? [])
    .filter(item => item.kind === 'file')
  const entries: FileSystemEntry[] = []
  for (const item of entry_items) {
    const entry = (item as EntryItem).webkitGetAsEntry?.()
    if (entry !== null && entry !== undefined) {
      entries.push(entry)
    }
  }

  if (entries.length === 0) {
    return {
      point,
      option_id,
      sources: Array.from(data_transfer.files ?? []).map(file => ({
        kind: 'file',
        name: file.name,
        files: [{ file, relative_path: file.name }],
      })),
    }
  }

  const sources = await Promise.all(entries
    .filter(entry => !skipped_name(entry.name))
    .map(collect_entry))
  return {
    point,
    option_id,
    sources: sources.filter((source): source is ImportDropSource => source !== null),
  }
}

export function is_image_file(file: File): boolean {
  return getImportMediaKind(file.type) === 'picture'
}
