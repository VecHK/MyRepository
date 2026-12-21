import { itemID, type Item } from '../../src/shared/item'
import { tagID, to_tag_snapshot, type Tag } from '../../src/shared/tag'
import {
  getImportOptionTagIds,
  parseImportOptionSteps,
  parseImportUploadOption,
  serializeImportOptionAttributes,
  type ImportUploadOption,
} from '../../src/web/views/Import/import-option-data'
import type { ImportWhiteboardPosition } from '../../src/web/views/Import/import-whiteboard-data'
import { makeItemView } from './item-view-fixtures'

const manga_tag: Tag = {
  id: tagID(11),
  title: 'type/manga',
  attributes: {},
}
const picture_tag: Tag = {
  id: tagID(12),
  title: 'media/picture',
  attributes: {},
}

function option_item(
  steps: ImportUploadOption['steps'],
  position: ImportWhiteboardPosition | null = null,
): Item {
  return makeItemView({
    id: itemID(91),
    title: '上传为漫画',
    tags: [tagID(90)],
    attributes: serializeImportOptionAttributes(steps, position),
    create_date: new Date('2026-01-01T00:00:00Z'),
    update_date: new Date('2026-01-01T00:00:00Z'),
  })
}

test('import option steps survive repository attribute serialization', () => {
  const steps: ImportUploadOption['steps'] = [
    { id: 1, kind: 'append', tag: manga_tag },
    {
      id: 2,
      kind: 'replace',
      from: manga_tag,
      to: picture_tag,
      when_source_missing: 'append_target',
    },
    { id: 3, kind: 'remove', tag: picture_tag },
  ]
  expect(parseImportOptionSteps(serializeImportOptionAttributes(steps, null).steps))
    .toEqual(steps)
})

test('parses an upload-option item from its title and attributes', () => {
  const steps: ImportUploadOption['steps'] = [
    { id: 1, kind: 'append', tag: manga_tag },
  ]
  expect(parseImportUploadOption(option_item(steps, { x: 48, y: 96 }))).toEqual({
    id: itemID(91),
    name: '上传为漫画',
    steps,
    position: { x: 48, y: 96 },
  })
})

test('invalid option data is rejected instead of poisoning the list', () => {
  expect(parseImportOptionSteps('{oops')).toBeNull()
  expect(parseImportOptionSteps([{ id: 1, kind: 'append' }])).toBeNull()
  expect(parseImportOptionSteps([{ id: 1, kind: 'replace', from: manga_tag }])).toBeNull()
  expect(parseImportUploadOption({ ...option_item([]), title: '   ' })).toBeNull()
  expect(parseImportUploadOption({
    ...option_item([]),
    attributes: { steps: '{nope}' },
  })).toBeNull()
})

test('upload option tags start from an empty list and apply the configured steps', () => {
  const option: ImportUploadOption = {
    id: itemID(91),
    name: '上传为漫画',
    steps: [
      { id: 1, kind: 'append', tag: manga_tag },
      { id: 2, kind: 'append', tag: picture_tag },
    ],
    position: null,
  }
  expect(getImportOptionTagIds(option)).toEqual([manga_tag.id, picture_tag.id])
  expect(getImportOptionTagIds({ ...option, steps: [] })).toEqual([])
})


test('persisted TagSnapshots strip server-managed reference_count from full Tag Items', () => {
  const full_tag = {
    id: manga_tag.id,
    title: manga_tag.title,
    attributes: { quick_tag_order: 1, reference_count: 12 },
  } as Tag
  expect(to_tag_snapshot(full_tag)).toEqual({
    id: manga_tag.id,
    title: 'type/manga',
    attributes: { quick_tag_order: 1 },
  })
})
