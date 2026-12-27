import { itemID, type Item } from '../../src/shared/item'
import { tagID, to_tag_snapshot, type Tag } from '../../src/shared/tag'
import {
  defaultImportOptionRuleSettings,
  getImportOptionChildSteps,
  importOptionAcceptsDropSource,
  importOptionAcceptsItem,
  getImportOptionTagIds,
  IMPORT_OPTION_SCHEMA_VERSION,
  isCurrentImportOptionSchema,
  parseImportOptionSteps,
  parseImportUploadOption,
  serializeImportOptionAttributes,
  serializeImportOptionSteps,
  type ImportOptionRuleSettings,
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
  rule: Partial<ImportOptionRuleSettings> = {},
): Item {
  return makeItemView({
    id: itemID(91),
    title: '上传为漫画',
    tags: [tagID(90)],
    attributes: serializeImportOptionAttributes({
      steps,
      position,
      ...defaultImportOptionRuleSettings(),
      ...rule,
    }),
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
  expect(parseImportOptionSteps(serializeImportOptionAttributes({
    steps,
    position: null,
    ...defaultImportOptionRuleSettings(),
  }).steps)).toEqual(steps)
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
    child_mode: 'none',
    child_depth: 0,
    child_steps: [],
    accept_mode: 'any',
  })
})

test('parses child rule settings and preserves separate child steps', () => {
  const steps: ImportUploadOption['steps'] = [{ id: 1, kind: 'append', tag: manga_tag }]
  const child_steps: ImportUploadOption['child_steps'] = [
    { id: 2, kind: 'append', tag: picture_tag },
  ]
  const parsed = parseImportUploadOption(option_item(steps, { x: 1, y: 2 }, {
    child_mode: 'different',
    child_depth: 2,
    child_steps,
  }))
  expect(parsed).toMatchObject({
    child_mode: 'different',
    child_depth: 2,
    child_steps,
    accept_mode: 'any',
    steps,
    position: { x: 1, y: 2 },
  })
  expect(isCurrentImportOptionSchema(option_item(steps).attributes)).toBe(true)
})

test('legacy upload options default to no child rule and can be upgraded', () => {
  const steps: ImportUploadOption['steps'] = [{ id: 1, kind: 'append', tag: manga_tag }]
  const legacy = makeItemView({
    id: itemID(91),
    title: '上传为漫画',
    tags: [tagID(90)],
    attributes: {
      steps: serializeImportOptionSteps(steps),
      import_whiteboard: { x: 5, y: 6 },
    },
    create_date: new Date('2026-01-01T00:00:00Z'),
    update_date: new Date('2026-01-01T00:00:00Z'),
  })
  expect(isCurrentImportOptionSchema(legacy.attributes)).toBe(false)
  const parsed = parseImportUploadOption(legacy)
  expect(parsed).toEqual({
    id: itemID(91),
    name: '上传为漫画',
    steps,
    position: { x: 5, y: 6 },
    child_mode: 'none',
    child_depth: 0,
    child_steps: [],
    accept_mode: 'any',
  })
  const upgraded = serializeImportOptionAttributes(parsed!)
  expect(upgraded.version).toBe(IMPORT_OPTION_SCHEMA_VERSION)
  expect(isCurrentImportOptionSchema(upgraded)).toBe(true)
  expect(parseImportUploadOption({ ...legacy, attributes: upgraded })).toEqual(parsed)
})

test('version 2 child-only options default accept_mode to any and upgrade to v3', () => {
  const valid = option_item([])
  const v2_attrs = { ...valid.attributes, version: 2 }
  delete v2_attrs.accept_mode
  const v2 = { ...valid, attributes: v2_attrs }
  expect(isCurrentImportOptionSchema(v2.attributes)).toBe(false)
  const parsed = parseImportUploadOption(v2)
  expect(parsed).toMatchObject({
    child_mode: 'none',
    child_depth: 0,
    child_steps: [],
    accept_mode: 'any',
  })
  const upgraded = serializeImportOptionAttributes(parsed!)
  expect(upgraded.version).toBe(IMPORT_OPTION_SCHEMA_VERSION)
  expect(upgraded.accept_mode).toBe('any')
  expect(isCurrentImportOptionSchema(upgraded)).toBe(true)
})

test('acceptance rules gate both whiteboard Items and direct folder uploads', () => {
  const leaf = { children: [] }
  const parent = { children: [itemID(2)] }
  expect(importOptionAcceptsItem({ accept_mode: 'any' }, parent)).toBe(true)
  expect(importOptionAcceptsItem({ accept_mode: 'leaf_only' }, parent)).toBe(false)
  expect(importOptionAcceptsItem({ accept_mode: 'leaf_only' }, leaf)).toBe(true)
  expect(importOptionAcceptsDropSource({ accept_mode: 'any' }, { kind: 'folder' })).toBe(true)
  expect(importOptionAcceptsDropSource({ accept_mode: 'leaf_only' }, { kind: 'folder' })).toBe(false)
  expect(importOptionAcceptsDropSource({ accept_mode: 'leaf_only' }, { kind: 'file' })).toBe(true)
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
  const valid = option_item([])
  for (const invalid of [
    { child_mode: 'bad' },
    { child_mode: 'same', child_depth: -1 },
    { child_mode: 'same', child_depth: 1.5 },
    { child_mode: 'different', child_steps: '[]' },
    { accept_mode: 'bad' },
  ]) {
    expect(parseImportUploadOption({
      ...valid,
      attributes: { ...valid.attributes, ...invalid },
    })).toBeNull()
  }
  expect(parseImportUploadOption({
    ...valid,
    attributes: { ...valid.attributes, version: 999 },
  })).toBeNull()
})

test('child steps follow mode and inclusive depth', () => {
  const steps: ImportUploadOption['steps'] = [{ id: 1, kind: 'append', tag: manga_tag }]
  const child_steps: ImportUploadOption['child_steps'] = [
    { id: 2, kind: 'append', tag: picture_tag },
  ]
  const option: ImportUploadOption = {
    id: itemID(91),
    name: '上传为漫画',
    steps,
    position: null,
    ...defaultImportOptionRuleSettings(),
    child_steps,
  }
  expect(getImportOptionChildSteps(option, 1)).toBeNull()
  expect(getImportOptionChildSteps({ ...option, child_mode: 'same' }, 1)).toBe(steps)
  expect(getImportOptionChildSteps({ ...option, child_mode: 'same', child_depth: 1 }, 2)).toBeNull()
  expect(getImportOptionChildSteps({ ...option, child_mode: 'same', child_depth: 2 }, 2)).toBe(steps)
  expect(getImportOptionChildSteps({ ...option, child_mode: 'same', child_depth: 0 }, 99)).toBe(steps)
  expect(getImportOptionChildSteps({ ...option, child_mode: 'different', child_depth: 1 }, 1)).toBe(child_steps)
  expect(getImportOptionChildSteps({ ...option, child_mode: 'different', child_depth: 1 }, 2)).toBeNull()
  expect(getImportOptionChildSteps(option, 0)).toBeNull()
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
    ...defaultImportOptionRuleSettings(),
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
