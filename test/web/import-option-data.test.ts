import { itemID, type Item } from '../../src/shared/item'
import { tagID, to_tag_snapshot, type Tag } from '../../src/shared/tag'
import {
  defaultImportOptionRuleSettings,
  getImportOptionChildSteps,
  importOptionAcceptsDropSource,
  importOptionAcceptsSubtreeDepth,
  getImportOptionAcceptDepth,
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

test('import options preserve item-field and JS-expression steps', () => {
  const steps: ImportUploadOption['steps'] = [
    { id: 1, kind: 'set_kind', value: 'author' },
    { id: 2, kind: 'set_attributes', source: 'literal', value: '{"score": 8}' },
    {
      id: 3,
      kind: 'set_attributes',
      source: 'expression',
      value: '({ ...$item.attributes, next: 1 })',
    },
    {
      id: 4,
      kind: 'set_release_date',
      source: 'literal',
      value: '2026-01-02T03:04:05.000Z',
    },
    {
      id: 5,
      kind: 'set_release_date',
      source: 'expression',
      value: 'null',
    },
  ]
  expect(parseImportOptionSteps(serializeImportOptionSteps(steps))).toEqual(steps)
  expect(parseImportUploadOption(option_item(steps))?.steps).toEqual(steps)
  expect(IMPORT_OPTION_SCHEMA_VERSION).toBe(5)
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
    accept_depth: 1,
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
    accept_depth: 1,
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
    accept_depth: 1,
  })
  const upgraded = serializeImportOptionAttributes(parsed!)
  expect(upgraded.version).toBe(IMPORT_OPTION_SCHEMA_VERSION)
  expect(isCurrentImportOptionSchema(upgraded)).toBe(true)
  expect(parseImportUploadOption({ ...legacy, attributes: upgraded })).toEqual(parsed)
})

test('version 2 child-only options default accept settings and upgrade to the current schema', () => {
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
    accept_depth: 1,
  })
  const upgraded = serializeImportOptionAttributes(parsed!)
  expect(upgraded.version).toBe(IMPORT_OPTION_SCHEMA_VERSION)
  expect(upgraded.accept_mode).toBe('any')
  expect(isCurrentImportOptionSchema(upgraded)).toBe(true)
})

test('version 3 options without accept_depth upgrade to the current schema', () => {
  const valid = option_item([], null, { accept_mode: 'leaf_only' })
  const v3_attrs = { ...valid.attributes, version: 3 }
  delete v3_attrs.accept_depth
  const v3 = { ...valid, attributes: v3_attrs }
  expect(isCurrentImportOptionSchema(v3.attributes)).toBe(false)
  const parsed = parseImportUploadOption(v3)
  expect(parsed).toMatchObject({ accept_mode: 'leaf_only', accept_depth: 1 })
  const upgraded = serializeImportOptionAttributes(parsed!)
  expect(upgraded.version).toBe(IMPORT_OPTION_SCHEMA_VERSION)
  expect(upgraded.accept_depth).toBe(1)
  expect(isCurrentImportOptionSchema(upgraded)).toBe(true)
})

test('version 4 options with accept_depth still load and upgrade to v5', () => {
  const valid = option_item([], { x: 1, y: 2 }, { accept_mode: 'leaf_only', accept_depth: 2 })
  const v4 = {
    ...valid,
    attributes: { ...valid.attributes, version: 4 },
  }
  expect(isCurrentImportOptionSchema(v4.attributes)).toBe(false)
  const parsed = parseImportUploadOption(v4)
  expect(parsed).not.toBeNull()
  expect(parsed).toMatchObject({
    accept_mode: 'leaf_only',
    accept_depth: 2,
  })
  expect(serializeImportOptionAttributes(parsed!).version).toBe(IMPORT_OPTION_SCHEMA_VERSION)
})

test('acceptance rules gate both whiteboard Items and direct folder uploads', () => {
  const any = { accept_mode: 'any' as const, accept_depth: 1 }
  const leaf = { accept_mode: 'leaf_only' as const, accept_depth: 1 }
  const depth2 = { accept_mode: 'max_depth' as const, accept_depth: 2 }
  expect(getImportOptionAcceptDepth(any)).toBeNull()
  expect(getImportOptionAcceptDepth(leaf)).toBe(0)
  expect(getImportOptionAcceptDepth(depth2)).toBe(2)
  expect(importOptionAcceptsSubtreeDepth(any, 99)).toBe(true)
  expect(importOptionAcceptsSubtreeDepth(leaf, 0)).toBe(true)
  expect(importOptionAcceptsSubtreeDepth(leaf, 1)).toBe(false)
  expect(importOptionAcceptsSubtreeDepth(depth2, 0)).toBe(true)
  expect(importOptionAcceptsSubtreeDepth(depth2, 2)).toBe(true)
  expect(importOptionAcceptsSubtreeDepth(depth2, 3)).toBe(false)
  expect(importOptionAcceptsDropSource(any, { kind: 'folder' })).toBe(true)
  expect(importOptionAcceptsDropSource(leaf, { kind: 'folder' })).toBe(false)
  expect(importOptionAcceptsDropSource(leaf, { kind: 'file' })).toBe(true)
  expect(importOptionAcceptsDropSource(depth2, { kind: 'folder' })).toBe(true)
})

test('invalid option data is rejected instead of poisoning the list', () => {
  expect(parseImportOptionSteps('{oops')).toBeNull()
  expect(parseImportOptionSteps([{ id: 1, kind: 'append' }])).toBeNull()
  expect(parseImportOptionSteps([{ id: 1, kind: 'replace', from: manga_tag }])).toBeNull()
  expect(parseImportOptionSteps([{ id: 1, kind: 'set_kind', value: 'Author' }])).toBeNull()
  expect(parseImportOptionSteps([{
    id: 1,
    kind: 'set_attributes',
    source: 'literal',
    value: '[]',
  }])).toBeNull()
  expect(parseImportOptionSteps([{
    id: 1,
    kind: 'set_attributes',
    source: 'expression',
    value: 'foo(',
  }])).toBeNull()
  expect(parseImportOptionSteps([{
    id: 1,
    kind: 'set_release_date',
    source: 'literal',
    value: 'not a date',
  }])).toBeNull()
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
    { accept_mode: 'max_depth', accept_depth: 0 },
    { accept_mode: 'max_depth', accept_depth: -1 },
    { accept_mode: 'max_depth', accept_depth: 1.5 },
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
