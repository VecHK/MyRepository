import {
  file_id_extension,
  make_file_name,
  make_tar_name,
  make_unique_file_name,
  sanitize_filename_part,
} from '../../src/web/views/Library/shared/download-filename'

test('filters filesystem-invalid characters', () => {
  expect(sanitize_filename_part('a<b>c:d"e/f\\g|h?i*j')).toBe('abcdefghij')
  expect(sanitize_filename_part('line\nbreak\tname')).toBe('linebreakname')
  expect(sanitize_filename_part('  trailing dots...  ')).toBe('trailing dots')
  expect(sanitize_filename_part('CON')).toBe('')
  expect(sanitize_filename_part('...')).toBe('')
})

test('parses FileID extensions', () => {
  expect(file_id_extension('123.jpg')).toBe('jpg')
  expect(file_id_extension('123.avif')).toBe('avif')
  expect(file_id_extension('123')).toBe('')
  expect(file_id_extension('123.')).toBe('')
  expect(file_id_extension('123.bad-ext')).toBe('')
})

test('makes file and tar names', () => {
  expect(make_file_name('Hello', '123.jpg')).toBe('Hello.jpg')
  expect(make_file_name('Hello', '123')).toBe('Hello')
  expect(make_file_name('???', '123.jpg')).toBe('untitled.jpg')
  expect(make_tar_name('???')).toBe('untitled.repo.tar')
})

test('does not append a suffix that is already present', () => {
  expect(make_file_name('chin04-0187.jpg', '1456.jpg')).toBe('chin04-0187.jpg')
  expect(make_file_name('chin04-0187.JPG', '1456.jpg')).toBe('chin04-0187.jpg')
  expect(make_file_name('cover.png', '1456.jpg')).toBe('cover.png.jpg')
  expect(make_file_name('Vol.04', '1456.jpg')).toBe('Vol.04.jpg')
  expect(make_file_name('no_extension', '1456')).toBe('no_extension')
})

test('deduplicates untitled names', () => {
  const used = new Set<string>()
  expect(make_unique_file_name('', '1.jpg', used)).toBe('untitled.jpg')
  expect(make_unique_file_name('', '2.jpg', used)).toBe('untitled(1).jpg')
  expect(make_unique_file_name('', '3.jpg', used)).toBe('untitled(2).jpg')
  expect(make_unique_file_name('Foo', '4.jpg', used)).toBe('Foo.jpg')
  expect(make_unique_file_name('Foo', '5.jpg', used)).toBe('Foo(1).jpg')
  expect(make_unique_file_name('Foo.jpg', '6.jpg', used)).toBe('Foo(2).jpg')
})
