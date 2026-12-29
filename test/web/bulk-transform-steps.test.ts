import { itemID, type Item } from '../../src/shared/item'
import { tagID } from '../../src/shared/tag'
import {
  apply_bulk_steps,
  normalize_bulk_attributes,
  parse_bulk_attributes_literal,
  plan_bulk_transform,
  type BulkStep,
} from '../../src/shared/bulk-transform-steps'
import {
  describe_bulk_step,
  validate_bulk_steps,
} from '../../src/web/views/BulkTransform/bulk-transform'
import {
  evaluate_bulk_expression,
  validate_bulk_expression,
} from '../../src/web/views/BulkTransform/expression'
import { makeItemView } from './item-view-fixtures'

const tag_a = { id: tagID(11), title: 'tag/a', attributes: {} }
const tag_b = { id: tagID(12), title: 'tag/b', attributes: {} }

function make_item(overrides: Partial<Item> = {}): Item {
  return makeItemView({ id: itemID(1), ...overrides })
}

test('ordered item steps update kind, replace attributes, set release_date and tags', () => {
  const item = make_item({
    kind: 'manga',
    attributes: { keep: true, nested: { n: 1 } },
    release_date: null,
    tags: [tag_a.id],
  })
  const release = '2024-05-06T07:08:09.000Z'
  const steps: BulkStep[] = [
    { id: 1, kind: 'set_kind', value: ' author ' },
    { id: 2, kind: 'set_attributes', source: 'literal', value: '{"b":2}' },
    { id: 3, kind: 'append', tag: tag_b },
    { id: 4, kind: 'set_release_date', source: 'literal', value: release },
  ]

  const applied = apply_bulk_steps(item, steps, evaluate_bulk_expression)
  expect(applied.patch).toEqual({
    kind: 'author',
    attributes: { b: 2 },
    tags: [tag_a.id, tag_b.id],
    release_date: release,
  })
  expect(applied.next_item).toMatchObject({
    kind: 'author',
    attributes: { b: 2 },
    tags: [tag_a.id, tag_b.id],
  })
  expect(applied.next_item.release_date?.toISOString()).toBe(release)
  // Replacement is not a merge, and the original Item is untouched.
  expect(item.attributes).toEqual({ keep: true, nested: { n: 1 } })
  expect(item.kind).toBe('manga')
  expect(item.release_date).toBeNull()
  expect(item.tags).toEqual([tag_a.id])
})

test('$item is a clone and later steps see the working values from earlier steps', () => {
  const item = make_item({
    kind: 'manga',
    attributes: { count: 1 },
    release_date: new Date('2024-01-02T03:04:05.000Z'),
  })
  const steps: BulkStep[] = [
    {
      id: 1,
      kind: 'set_attributes',
      source: 'expression',
      value: '($item.attributes.count = 99, $item.attributes)',
    },
    {
      id: 2,
      kind: 'set_attributes',
      source: 'expression',
      value: '({ ...$item.attributes, kindBefore: $item.kind })',
    },
    { id: 3, kind: 'set_kind', value: 'author' },
    {
      id: 4,
      kind: 'set_attributes',
      source: 'expression',
      value: '({ ...$item.attributes, kindAfter: $item.kind, first: $item.attributes.count })',
    },
    {
      id: 5,
      kind: 'set_release_date',
      source: 'expression',
      value: 'new Date("2030-02-03T04:05:06.000Z")',
    },
  ]

  const applied = apply_bulk_steps(item, steps, evaluate_bulk_expression)
  expect(applied.patch.attributes).toEqual({
    count: 99,
    kindBefore: 'manga',
    kindAfter: 'author',
    first: 99,
  })
  expect(applied.patch.kind).toBe('author')
  expect(applied.patch.release_date).toBe('2030-02-03T04:05:06.000Z')
  expect(item.attributes).toEqual({ count: 1 })
  expect(item.kind).toBe('manga')
  expect(item.release_date?.toISOString()).toBe('2024-01-02T03:04:05.000Z')
})

test('release_date expressions accept Date, ISO strings, millisecond numbers and null', () => {
  const base = make_item({ release_date: new Date('2024-01-01T00:00:00.000Z') })
  const set = (value: string) => apply_bulk_steps(base, [{
    id: 1,
    kind: 'set_release_date',
    source: 'expression',
    value,
  }], evaluate_bulk_expression).patch.release_date

  expect(set('new Date("2026-12-31T23:59:59.000Z")'))
    .toBe('2026-12-31T23:59:59.000Z')
  expect(set('"2026-12-31T23:59:59+08:00"')).toBe('2026-12-31T15:59:59.000Z')
  expect(set('Date.UTC(2026, 11, 31)')).toBe('2026-12-31T00:00:00.000Z')
  expect(set('$item.release_date')).toBeUndefined()
  const cleared = apply_bulk_steps(base, [{
    id: 1,
    kind: 'set_release_date',
    source: 'expression',
    value: 'null',
  }], evaluate_bulk_expression)
  expect(cleared.patch.release_date).toBeNull()
  expect(cleared.next_item.release_date).toBeNull()

  for (const bad of ['undefined', 'true', '{}', '"not a date"', 'NaN']) {
    expect(() => apply_bulk_steps(base, [{
      id: 1,
      kind: 'set_release_date',
      source: 'expression',
      value: bad,
    }], evaluate_bulk_expression), bad).toThrow(/设置 release_date|release_date 必须/)
  }
})

test('attributes validation accepts JSON values and rejects non-JSON JS results', () => {
  expect(parse_bulk_attributes_literal('{"foo":[1,true,null,{"x":"y"}]}')).toEqual({
    foo: [1, true, null, { x: 'y' }],
  })
  expect(parse_bulk_attributes_literal('{}')).toEqual({})
  for (const bad of ['', '[]', 'null', '{', '{"x":undefined}', '{"x":1} trailing']) {
    expect(() => parse_bulk_attributes_literal(bad), bad).toThrow()
  }

  for (const bad of [
    '[]',
    'null',
    'new Date()',
    '{ x: NaN }',
    '{ x: Infinity }',
    '{ x: undefined }',
    '[1, undefined]',
  ]) {
    expect(() => normalize_bulk_attributes(evaluate_bulk_expression(bad, make_item())), bad)
      .toThrow(/attributes/)
  }
  expect(() => normalize_bulk_attributes({
    nested: { value: undefined },
  })).toThrow(/undefined/)
})

test('kind steps only apply to entity Items and reject invalid slugs', () => {
  const file = make_item({ role: 'file', kind: null, blob_id: 'blob' as never })
  const no_op = apply_bulk_steps(file, [{
    id: 1,
    kind: 'set_kind',
    value: 'author',
  }], evaluate_bulk_expression)
  expect(no_op.patch).toEqual({})

  const entity = make_item({ kind: 'manga' })
  expect(apply_bulk_steps(entity, [{
    id: 1,
    kind: 'set_kind',
    value: 'author',
  }], evaluate_bulk_expression).patch.kind).toBe('author')

  for (const bad of ['', 'Author', 'foo/bar', 'a'.repeat(65)]) {
    expect(() => apply_bulk_steps(entity, [{
      id: 1,
      kind: 'set_kind',
      value: bad,
    }], evaluate_bulk_expression), bad).toThrow(/kind/)
  }
})

test('expressions are synchronous and errors identify the Item and step', () => {
  const item = make_item({ id: itemID(42) })
  expect(() => apply_bulk_steps(item, [{
    id: 7,
    kind: 'set_attributes',
    source: 'expression',
    value: 'Promise.resolve({})',
  }], evaluate_bulk_expression)).toThrow(/步骤 7.*同步返回/)

  expect(() => plan_bulk_transform([item], [{
    id: 8,
    kind: 'set_attributes',
    source: 'expression',
    value: '({ a: missing_variable })',
  }], evaluate_bulk_expression)).toThrow(/Item\(id=42\).*步骤 8/)

  expect(validate_bulk_expression('')).toMatch(/不能为空/)
  expect(validate_bulk_expression('foo(')).toMatch(/语法错误/)
  expect(validate_bulk_expression('foo; bar')).toMatch(/语法错误/)
  expect(validate_bulk_expression('({ ...$item.attributes, ok: true })')).toBeNull()
})

test('step validation checks literal values and compile-time expression syntax', () => {
  expect(validate_bulk_steps([])).toBe('请至少添加一个步骤')
  expect(validate_bulk_steps([
    { id: 1, kind: 'set_attributes', source: 'literal', value: '[]' },
  ])).toMatch(/attributes 必须是 JSON 对象/)
  expect(validate_bulk_steps([
    { id: 1, kind: 'set_attributes', source: 'expression', value: 'foo(' },
  ])).toMatch(/语法错误/)
  expect(validate_bulk_steps([
    { id: 1, kind: 'set_release_date', source: 'expression', value: '' },
  ])).toMatch(/请填写 release_date/)
  expect(validate_bulk_steps([
    { id: 1, kind: 'set_kind', value: 'Author' },
  ])).toMatch(/kind/)
  expect(validate_bulk_steps([
    { id: 1, kind: 'set_kind', value: ' author ' },
    { id: 2, kind: 'set_attributes', source: 'literal', value: '{"ok":true}' },
    { id: 3, kind: 'set_release_date', source: 'literal', value: null },
  ])).toBeNull()
})

test('plans include only Items changed by new fields and describe them', () => {
  const unchanged = make_item({ id: itemID(1), kind: 'author', attributes: {} })
  const changed = make_item({ id: itemID(2), kind: 'manga', attributes: {} })
  const plans = plan_bulk_transform([unchanged, changed], [
    { id: 1, kind: 'set_attributes', source: 'literal', value: '{}' },
    { id: 2, kind: 'set_kind', value: 'author' },
  ], evaluate_bulk_expression)
  expect(plans.map(plan => plan.item.id)).toEqual([itemID(2)])
  expect(plans[0]!.patch).toEqual({ kind: 'author' })

  expect(describe_bulk_step({
    id: 1,
    kind: 'set_attributes',
    source: 'expression',
    value: '({ ok: true })',
  })).toBe('设置 attributes = ({ ok: true })')
  expect(describe_bulk_step({
    id: 2,
    kind: 'set_release_date',
    source: 'literal',
    value: null,
  })).toBe('清空 release_date')
})
