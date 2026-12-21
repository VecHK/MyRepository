import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pack } from 'tar-stream'
import { create_tar, type TarEntry } from '../../../src/web/views/Library/shared/tar'
import {
  RepoArchiveError,
  collect_entry_bytes,
  iterate_repo_archive_entries,
} from '../../../src/server/v3/archive'

let tmp_dir: string

beforeEach(async () => {
  tmp_dir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-v3-tar-'))
})

afterEach(async () => {
  await fs.rm(tmp_dir, { recursive: true, force: true })
})

type CollectedEntry = {
  kind: 'structure' | 'file' | 'directory'
  name: string
  file_id: string | null
  size: number
  data: Buffer
}

async function collect_entries(archive_path: string): Promise<CollectedEntry[]> {
  const result: CollectedEntry[] = []
  for await (const entry of iterate_repo_archive_entries(archive_path)) {
    result.push({
      kind: entry.kind,
      name: entry.name,
      file_id: entry.file_id,
      size: entry.size,
      data: await collect_entry_bytes(entry.stream, entry.size),
    })
  }
  return result
}

async function write_bytes(name: string, bytes: Uint8Array): Promise<string> {
  const archive_path = path.join(tmp_dir, name)
  await fs.writeFile(archive_path, bytes)
  return archive_path
}

async function tar_with_create_tar(entries: TarEntry[]): Promise<Buffer> {
  const blob = create_tar(entries)
  return Buffer.from(await blob.arrayBuffer())
}

type PackEntry = {
  name: string
  type?: 'file' | 'directory' | 'symlink' | 'link'
  data?: Uint8Array
  linkname?: string
}

async function tar_with_pack(entries: PackEntry[]): Promise<Buffer> {
  const packer = pack()
  const chunks: Buffer[] = []
  const done = (async () => {
    for await (const chunk of packer) {
      chunks.push(Buffer.from(chunk as Uint8Array))
    }
  })()
  for (const entry of entries) {
    if (entry.type === 'directory') {
      packer.entry({ name: entry.name, type: 'directory' })
    } else if (entry.type === 'symlink' || entry.type === 'link') {
      packer.entry({
        name: entry.name,
        type: entry.type,
        linkname: entry.linkname ?? '/etc/passwd',
      })
    } else {
      const data = entry.data ?? new Uint8Array()
      packer.entry({ name: entry.name, size: data.byteLength, type: 'file' }, data)
    }
  }
  packer.finalize()
  await done
  return Buffer.concat(chunks)
}

function valid_pack_entries(): PackEntry[] {
  return [
    { name: 'structure.json', data: Buffer.from('{"format":"myrepository-repo","version":2}') },
    { name: 'file_pool/', type: 'directory' },
    { name: 'file_pool/a.jpg', data: new Uint8Array([1, 2, 3]) },
  ]
}

describe('iterate_repo_archive_entries', () => {
  it('reads create_tar archives (PAX paths, directory entries, arbitrary entry order)', async () => {
    const long_name = `file_pool/${'长'.repeat(40)}.jpg`
    const entries = await tar_with_create_tar([
      {
        name: 'file_pool/a.jpg',
        data: new Blob([new Uint8Array([1, 2, 3])]),
        birth_time: 1,
        mtime: 1,
      },
      {
        name: long_name,
        data: new Blob([new Uint8Array([9])]),
        birth_time: 1,
        mtime: 1,
      },
      {
        name: 'file_pool/',
        data: new Blob(),
        birth_time: 1,
        mtime: 1,
        kind: 'directory',
      },
      {
        name: 'structure.json',
        data: new Blob(['{"format":"myrepository-repo","version":2}']),
        birth_time: 1,
        mtime: 1,
      },
    ])
    const archive_path = await write_bytes('create-tar.repo.tar', entries)

    const collected = await collect_entries(archive_path)
    expect(collected.map(entry => [entry.kind, entry.name])).toEqual([
      ['file', 'file_pool/a.jpg'],
      ['file', long_name],
      ['directory', 'file_pool/'],
      ['structure', 'structure.json'],
    ])
    expect(collected[0]!.data).toEqual(Buffer.from([1, 2, 3]))
    expect(collected[1]!.file_id).toBe(`${'长'.repeat(40)}.jpg`)
    expect(collected[2]!.data.byteLength).toBe(0)
    expect(collected[3]!.file_id).toBeNull()
  })

  it('accepts archives without a file_pool directory entry', async () => {
    const archive_path = await write_bytes('no-dir.repo.tar', await tar_with_pack([
      { name: 'structure.json', data: Buffer.from('{}') },
      { name: 'file_pool/a.jpg', data: new Uint8Array([1]) },
    ]))
    const collected = await collect_entries(archive_path)
    expect(collected.map(entry => entry.kind)).toEqual(['structure', 'file'])
  })

  it.each([
    '../evil',
    '/structure.json',
    'file_pool/../structure.json',
    'file_pool/a/b.jpg',
    'file_pool/.',
    'file_pool/..',
    'file_pool\\a.jpg',
    'notes.txt',
    'file_pool',
  ])('rejects unexpected entry name %j', async (bad_name) => {
    const archive_path = await write_bytes('bad-name.repo.tar', await tar_with_pack([
      ...valid_pack_entries(),
      { name: bad_name, data: new Uint8Array([1]) },
    ]))
    await expect(collect_entries(archive_path)).rejects.toMatchObject({
      code: 'invalid_tar_entry',
    })
  })

  it('rejects an unexpected directory entry', async () => {
    const archive_path = await write_bytes('bad-dir.repo.tar', await tar_with_pack([
      ...valid_pack_entries(),
      { name: 'other/', type: 'directory' },
    ]))
    await expect(collect_entries(archive_path)).rejects.toMatchObject({
      code: 'invalid_tar_entry',
    })
  })

  it('rejects symlinks, hardlinks and other non-regular entries', async () => {
    const symlink_path = await write_bytes('symlink.repo.tar', await tar_with_pack([
      ...valid_pack_entries(),
      { name: 'file_pool/link.jpg', type: 'symlink', linkname: '/etc/passwd' },
    ]))
    await expect(collect_entries(symlink_path)).rejects.toMatchObject({
      code: 'invalid_tar_entry',
    })

    const hardlink_path = await write_bytes('hardlink.repo.tar', await tar_with_pack([
      ...valid_pack_entries(),
      { name: 'file_pool/link.jpg', type: 'link', linkname: 'file_pool/a.jpg' },
    ]))
    await expect(collect_entries(hardlink_path)).rejects.toMatchObject({
      code: 'invalid_tar_entry',
    })
  })

  it('rejects duplicate entries', async () => {
    const duplicate_structure = await write_bytes('dup-structure.repo.tar', await tar_with_pack([
      ...valid_pack_entries(),
      { name: 'structure.json', data: Buffer.from('{}') },
    ]))
    await expect(collect_entries(duplicate_structure)).rejects.toMatchObject({
      code: 'invalid_tar_entry',
    })

    const duplicate_file = await write_bytes('dup-file.repo.tar', await tar_with_pack([
      ...valid_pack_entries(),
      { name: 'file_pool/a.jpg', data: new Uint8Array([4]) },
    ]))
    await expect(collect_entries(duplicate_file)).rejects.toMatchObject({
      code: 'invalid_tar_entry',
    })

    const duplicate_dir = await write_bytes('dup-dir.repo.tar', await tar_with_pack([
      ...valid_pack_entries(),
      { name: 'file_pool/', type: 'directory' },
    ]))
    await expect(collect_entries(duplicate_dir)).rejects.toMatchObject({
      code: 'invalid_tar_entry',
    })
  })

  it('rejects structure.json as a directory', async () => {
    const archive_path = await write_bytes('structure-dir.repo.tar', await tar_with_pack([
      { name: 'structure.json/', type: 'directory' },
      { name: 'file_pool/', type: 'directory' },
    ]))
    await expect(collect_entries(archive_path)).rejects.toMatchObject({
      code: 'invalid_tar_entry',
    })
  })

  it('rejects truncated archives', async () => {
    const bytes = await tar_with_create_tar([
      {
        name: 'structure.json',
        data: new Blob(['{"format":"myrepository-repo","version":2}']),
        birth_time: 1,
        mtime: 1,
      },
      {
        name: 'file_pool/a.jpg',
        data: new Blob([new Uint8Array([1, 2, 3, 4, 5])]),
        birth_time: 1,
        mtime: 1,
      },
    ])

    for (const cut of [100, bytes.byteLength - 600, bytes.byteLength - 1]) {
      const archive_path = await write_bytes(`truncated-${cut}.repo.tar`, bytes.subarray(0, cut))
      await expect(collect_entries(archive_path)).rejects.toBeInstanceOf(RepoArchiveError)
    }
  })

  it('rejects non-tar bytes', async () => {
    const archive_path = await write_bytes('garbage.repo.tar', Buffer.from('not a tar archive'))
    await expect(collect_entries(archive_path)).rejects.toBeInstanceOf(RepoArchiveError)
  })
})
