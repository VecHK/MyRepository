import fs from 'node:fs'
import { extract } from 'tar-stream'
import { RepoArchiveError, error_message } from './errors'
import {
  ARCHIVE_FILE_POOL_DIR,
  ARCHIVE_STRUCTURE_PATH,
  archive_file_id_from_path,
  is_safe_file_pool_path,
} from './path-safety'

export const MAX_REPO_ARCHIVE_ENTRIES = 1_000_000
export const MAX_REPO_ARCHIVE_STRUCTURE_BYTES = 64 * 1024 * 1024

export type RepoArchiveTarEntryKind = 'structure' | 'file' | 'directory'

/**
 * A structurally validated tar entry. `stream` must be consumed (or drained)
 * before asking the iterator for the next entry; tar-stream applies
 * backpressure until the current entry body is read.
 */
export type RepoArchiveTarEntry = {
  kind: RepoArchiveTarEntryKind
  name: string
  /** Only set for `kind === 'file'`: the legacy FileID (path minus file_pool/). */
  file_id: string | null
  size: number
  stream: AsyncIterable<Uint8Array>
}

function is_supported_directory_name(name: string): boolean {
  return name === ARCHIVE_FILE_POOL_DIR || name === `${ARCHIVE_FILE_POOL_DIR}/`
}

function describe_bad_entry(name: string, type: string): string {
  return `归档包含不允许的条目：name=${JSON.stringify(name)} type=${JSON.stringify(type)}`
}

/**
 * Strict, read-only wrapper around tar-stream's extractor.
 *
 * The archive layout is fixed:
 *   - `structure.json` (one regular file)
 *   - `file_pool/` (optional single directory entry)
 *   - `file_pool/<safe FileID>` (regular files)
 *
 * Symlinks/hardlinks/devices and unexpected names are rejected. The tar is
 * never extracted to the filesystem by its entry names.
 */
export async function* iterate_repo_archive_entries(
  archive_path: string,
): AsyncGenerator<RepoArchiveTarEntry> {
  const source = fs.createReadStream(archive_path)
  const extractor = extract()
  // The async iterator installs its own error listener, but install a no-op
  // one first so an early source error can never surface as an unhandled
  // 'error' event before the loop starts.
  extractor.on('error', () => {})
  source.on('error', error => {
    extractor.destroy(error)
  })
  source.pipe(extractor)

  const seen = new Set<string>()
  let entry_count = 0

  try {
    for await (const entry of extractor) {
      entry_count += 1
      if (entry_count > MAX_REPO_ARCHIVE_ENTRIES) {
        throw new RepoArchiveError(
          'invalid_tar',
          `归档条目数超过上限（${MAX_REPO_ARCHIVE_ENTRIES}）`,
        )
      }

      const header = entry.header
      const name = header.name
      const type = header.type

      if (type === 'directory') {
        if (!is_supported_directory_name(name)) {
          throw new RepoArchiveError('invalid_tar_entry', describe_bad_entry(name, type))
        }
        if (header.size !== 0) {
          throw new RepoArchiveError(
            'invalid_tar_entry',
            `目录条目不允许带数据：name=${JSON.stringify(name)} size=${header.size}`,
          )
        }
        const canonical = `${ARCHIVE_FILE_POOL_DIR}/`
        if (seen.has(canonical)) {
          throw new RepoArchiveError('invalid_tar_entry', `归档条目重复：${canonical}`)
        }
        seen.add(canonical)
        yield {
          kind: 'directory',
          name: canonical,
          file_id: null,
          size: 0,
          stream: entry as unknown as AsyncIterable<Uint8Array>,
        }
        continue
      }

      if (type !== 'file') {
        throw new RepoArchiveError('invalid_tar_entry', describe_bad_entry(name, type))
      }
      if (!Number.isSafeInteger(header.size) || header.size < 0) {
        throw new RepoArchiveError(
          'invalid_tar',
          `归档条目大小非法：name=${JSON.stringify(name)} size=${String(header.size)}`,
        )
      }

      if (name === ARCHIVE_STRUCTURE_PATH) {
        if (seen.has(ARCHIVE_STRUCTURE_PATH)) {
          throw new RepoArchiveError('invalid_tar_entry', `归档条目重复：${ARCHIVE_STRUCTURE_PATH}`)
        }
        if (header.size > MAX_REPO_ARCHIVE_STRUCTURE_BYTES) {
          throw new RepoArchiveError(
            'invalid_tar',
            `structure.json 超过大小上限（${MAX_REPO_ARCHIVE_STRUCTURE_BYTES} 字节）`,
          )
        }
        seen.add(ARCHIVE_STRUCTURE_PATH)
        yield {
          kind: 'structure',
          name: ARCHIVE_STRUCTURE_PATH,
          file_id: null,
          size: header.size,
          stream: entry as unknown as AsyncIterable<Uint8Array>,
        }
        continue
      }

      if (!is_safe_file_pool_path(name)) {
        throw new RepoArchiveError('invalid_tar_entry', describe_bad_entry(name, type))
      }
      if (seen.has(name)) {
        throw new RepoArchiveError('invalid_tar_entry', `归档条目重复：${name}`)
      }
      const file_id = archive_file_id_from_path(name)
      if (file_id === null) {
        throw new RepoArchiveError('invalid_tar_entry', describe_bad_entry(name, type))
      }
      seen.add(name)
      yield {
        kind: 'file',
        name,
        file_id,
        size: header.size,
        stream: entry as unknown as AsyncIterable<Uint8Array>,
      }
    }
  } catch (error) {
    if (error instanceof RepoArchiveError) {
      throw error
    }
    throw new RepoArchiveError(
      'invalid_tar',
      `读取归档失败：${error_message(error)}`,
    )
  } finally {
    // Always tear down both ends, including when the consumer stops early or
    // throws while handling an entry.
    source.destroy()
    extractor.destroy()
  }
}

export async function* read_entry_bytes(
  stream: AsyncIterable<Uint8Array>,
  expected_size: number,
): AsyncGenerator<Uint8Array> {
  let received = 0
  for await (const chunk of stream) {
    received += chunk.byteLength
    if (received > expected_size) {
      throw new RepoArchiveError('invalid_tar', '归档条目内容超过声明的 size')
    }
    yield chunk
  }
  if (received !== expected_size) {
    throw new RepoArchiveError(
      'invalid_tar',
      `归档条目被截断：期望 ${expected_size} 字节，实际 ${received} 字节`,
    )
  }
}

export async function collect_entry_bytes(
  stream: AsyncIterable<Uint8Array>,
  expected_size: number,
): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of read_entry_bytes(stream, expected_size)) {
    chunks.push(Buffer.from(chunk))
  }
  return Buffer.concat(chunks, expected_size)
}

export async function drain_entry(stream: AsyncIterable<Uint8Array>): Promise<void> {
  for await (const _chunk of stream) {
    // discard
  }
}
