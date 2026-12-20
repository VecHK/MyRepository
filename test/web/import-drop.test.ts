import { itemID } from '../../src/server/core/Item'
import {
  collect_import_drop,
  collect_import_image_drag,
  get_import_drag_kind,
  has_import_clipboard_file,
  is_image_file,
} from '../../src/web/views/Import/import-drop'

function file_entry(name: string, full_path: string, body = 'test'): FileSystemFileEntry {
  return {
    isFile: true,
    isDirectory: false,
    name,
    fullPath: full_path,
    file: (success: (file: File) => void) => {
      success(new File([body], name, { type: 'image/png' }))
    },
  } as unknown as FileSystemFileEntry
}

function directory_entry(
  name: string,
  full_path: string,
  children: FileSystemEntry[],
): FileSystemDirectoryEntry {
  let read_count = 0
  return {
    isFile: false,
    isDirectory: true,
    name,
    fullPath: full_path,
    createReader: () => ({
      readEntries: (success: (entries: FileSystemEntry[]) => void) => {
        const batch = read_count === 0 ? children : []
        read_count += 1
        success(batch)
      },
    }),
  } as unknown as FileSystemDirectoryEntry
}

function transfer_for(entries: FileSystemEntry[]): DataTransfer {
  return {
    items: entries.map(entry => ({
      kind: 'file',
      webkitGetAsEntry: () => entry,
    })),
    files: [],
  } as unknown as DataTransfer
}

test('collects a dropped folder recursively and sorts its files by relative path', async () => {
  const folder = directory_entry('book', '/book', [
    file_entry('b.png', '/book/b.png'),
    directory_entry('chapter', '/book/chapter', [
      file_entry('c.png', '/book/chapter/c.png'),
    ]),
    file_entry('a.png', '/book/a.png'),
    file_entry('.DS_Store', '/book/.DS_Store'),
  ])

  const payload = await collect_import_drop(
    transfer_for([folder]),
    { x: 31, y: 47 },
  )

  expect(payload.point).toEqual({ x: 31, y: 47 })
  expect(payload.sources).toHaveLength(1)
  expect(payload.sources[0].kind).toBe('folder')
  expect(payload.sources[0].name).toBe('book')
  expect(payload.sources[0].files.map(file => file.relative_path)).toEqual([
    'book/a.png',
    'book/b.png',
    'book/chapter/c.png',
  ])
})

test('falls back to the flat file list when entries are unavailable', async () => {
  const file = new File(['content'], 'flat.png', { type: 'image/png' })
  const payload = await collect_import_drop({
    items: [],
    files: [file],
  } as unknown as DataTransfer, { x: 0, y: 0 })

  expect(payload.sources).toEqual([{
    kind: 'file',
    name: 'flat.png',
    files: [{ file, relative_path: 'flat.png' }],
  }])
})

test('recognizes images only from an explicit image Content-Type, without guessing extensions', () => {
  expect(is_image_file(new File([], 'a.png', { type: 'image/png' }))).toBe(true)
  expect(is_image_file(new File([], 'A.JPEG'))).toBe(false)
  expect(is_image_file(new File([], 'a.jpeg', { type: 'application/octet-stream' }))).toBe(false)
  expect(is_image_file(new File([], 'book.djvu', { type: 'image/vnd.djvu' }))).toBe(false)
  expect(is_image_file(new File([], 'notes.txt', { type: 'text/plain' }))).toBe(false)
})

test('carries the upload-option drop target into the payload', async () => {
  const file = new File(['content'], 'option-target.png', { type: 'image/png' })
  const payload = await collect_import_drop({
    items: [],
    files: [file],
  } as unknown as DataTransfer, { x: 1, y: 2 }, itemID(417))
  expect(payload.option_id).toBe(417)
})

test('classifies drag data and ignores text-only content drags', () => {
  const text_item = { kind: 'string', type: 'text/plain' }
  expect(get_import_drag_kind({
    types: ['text/plain'],
    items: [text_item],
    files: [],
  } as unknown as DataTransfer)).toBeNull()
  expect(get_import_drag_kind({
    types: ['Files'],
    items: [text_item],
    files: [],
  } as unknown as DataTransfer)).toBe('files')
  expect(get_import_drag_kind({
    types: ['text/html', 'image/png'],
    items: [
      text_item,
      { kind: 'file', type: 'image/png', getAsFile: () => null },
    ],
    files: [],
  } as unknown as DataTransfer)).toBe('images')
})

test('an image-content drag keeps only image file items and drops text items', () => {
  const image = new File(['image'], 'dragged-image.png', { type: 'image/png' })
  const pdf = new File(['pdf'], 'dragged-document.pdf', { type: 'application/pdf' })
  const payload = collect_import_image_drag({
    types: ['text/html', 'image/png'],
    items: [
      { kind: 'string', type: 'text/html' },
      { kind: 'file', type: 'image/png', getAsFile: () => image },
      { kind: 'file', type: 'application/pdf', getAsFile: () => pdf },
    ],
    files: [image, pdf],
  } as unknown as DataTransfer, { x: 10, y: 20 })

  expect(payload.point).toEqual({ x: 10, y: 20 })
  expect(payload.sources).toEqual([{
    kind: 'file',
    name: 'dragged-image.png',
    files: [{ file: image, relative_path: 'dragged-image.png' }],
  }])
})

test('clipboard detection requires at least one file and ignores text-only clipboards', () => {
  expect(has_import_clipboard_file({
    types: ['text/plain'],
    items: [{ kind: 'string', type: 'text/plain' }],
    files: [],
  } as unknown as DataTransfer)).toBe(false)
  expect(has_import_clipboard_file({
    types: ['Files'],
    items: [],
    files: [new File(['data'], 'clipboard.png', { type: 'image/png' })],
  } as unknown as DataTransfer)).toBe(true)
  expect(has_import_clipboard_file({
    types: [],
    items: [{ kind: 'file', type: 'text/plain', getAsFile: () => null }],
    files: [],
  } as unknown as DataTransfer)).toBe(true)
})
