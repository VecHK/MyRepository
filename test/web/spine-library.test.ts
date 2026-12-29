import { describe, expect, test } from 'vitest'

import type { FilterGroup } from '../../src/shared/filter'
import { itemID, tagID, type Item } from '../../src/shared/item'
import type { Tag } from '../../src/shared/tag'
import type { SpineDesign, TextureSource } from '../../src/web/views/Bookshelf/book-texture'
import {
  build_custom_spine_filter,
  build_related_spine_filter,
  clone_spine_design,
  load_custom_spine_candidates,
  load_related_spine_candidates,
  merge_spine_library,
  related_tag_ids_in_order,
  spine_candidate_from_item,
  type SpineLibraryListing,
} from '../../src/web/views/Bookshelf/spine-library'
import {
  ITEM_VIEW_CREATE_DATE,
  ITEM_VIEW_UPDATE_DATE,
  makeItemView,
} from './item-view-fixtures'

const custom_spine_rule = {
  name: 'attribute_object_match',
  input: {
    attr_name: 'book_texture',
    match: { version: 2, mode: 'custom-spine' },
  },
  logic: 'and',
  invert: false,
}

function make_design(): SpineDesign {
  return {
    thickness: 52,
    background: '#ffffff',
    layers: [{
      kind: 'text',
      text: '书脊标题',
      size: 24,
      color: '#112233',
      vertical: true,
      bold: false,
      x: 0.5,
      y: 0.5,
    }],
  }
}

function make_spine_item(id: number, title = `书 ${id}`, design = make_design()): Item {
  const image = {
    file_id: 'cover.png' as TextureSource['file_id'],
    width: 600,
    height: 900,
  }
  return makeItemView({
    id: itemID(id),
    title,
    attributes: {
      book_texture: {
        version: 2,
        mode: 'custom-spine',
        spine_design: design,
        sources: [{ ...image, crop: { x: 0, y: 0, width: 1, height: 1 } }],
        assets: {
          kind: 'single',
          faces: { front: image },
          thumbs: { front: image },
        },
      },
    },
  })
}

function make_tag(id: number, title: string): Tag {
  return {
    id: tagID(id),
    role: 'tag',
    kind: null,
    title,
    attributes: { reference_count: 0 },
    parent_id: null,
    order_index: null,
    blob_id: null,
    release_date: null,
    create_date: new Date(ITEM_VIEW_CREATE_DATE),
    update_date: new Date(ITEM_VIEW_UPDATE_DATE),
    children: [],
    blob: null,
    cover: null,
  }
}

function related_tag_input(payload: Parameters<SpineLibraryListing>[0]): number | undefined {
  return payload.filter_groups
    .flatMap(group => group.rules)
    .filter(rule => rule.name === 'has_tag')
    .map(rule => Number(rule.input))
    .at(-1)
}

describe('spine library filters', () => {
  test('queries only custom-spine book textures and adds a trimmed title filter on demand', () => {
    expect(build_custom_spine_filter()).toEqual({
      logic: 'and',
      invert: false,
      rules: [custom_spine_rule],
    })
    expect(build_custom_spine_filter(' 漫画 ')).toEqual({
      logic: 'and',
      invert: false,
      rules: [custom_spine_rule, {
        name: 'title',
        input: '漫画',
        logic: 'and',
        invert: false,
      }],
    })
    expect(build_custom_spine_filter('   ')).toEqual(build_custom_spine_filter())
    expect(build_related_spine_filter(tagID(9))).toEqual({
      logic: 'and',
      invert: false,
      rules: [custom_spine_rule, {
        name: 'has_tag',
        input: tagID(9),
        logic: 'and',
        invert: false,
      }],
    })
  })

  test('keeps only sys/related tags and preserves the current item tag order', () => {
    const tags = [
      make_tag(2, 'sys/related/group-b'),
      make_tag(1, 'type/manga'),
      make_tag(3, 'sys/related/group-a'),
    ]
    expect(related_tag_ids_in_order(
      [tagID(3), tagID(1), tagID(3), tagID(2)],
      tags,
    )).toEqual([tagID(3), tagID(2)])
  })
})

describe('spine library candidates', () => {
  test('reads a valid saved design and rejects items without a custom spine', () => {
    const candidate = spine_candidate_from_item(make_spine_item(7, '可用书脊'))
    expect(candidate).toEqual({
      id: itemID(7),
      title: '可用书脊',
      design: make_design(),
    })
    expect(spine_candidate_from_item(makeItemView({ id: itemID(8) }))).toBeNull()
  })

  test('title search applies only to the general list, which keeps at most 50 other books', async () => {
    const current = make_spine_item(1000, '当前书')
    const invalid = makeItemView({ id: itemID(999), title: '损坏书脊' })
    const general = Array.from({ length: 52 }, (_, index) => make_spine_item(index + 1))
    const content_filter: FilterGroup = {
      logic: 'and',
      invert: false,
      rules: [{ name: 'has_tag', input: tagID(88), logic: 'and', invert: false }],
    }
    const calls: Parameters<SpineLibraryListing>[0][] = []
    const list_items: SpineLibraryListing = async payload => {
      calls.push(payload)
      return [current, invalid, ...general]
    }

    const result = await load_custom_spine_candidates(
      list_items,
      current.id,
      ' 书 ',
      content_filter,
    )

    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      sort_by: 'update_date',
      desc: true,
      limit: 51,
    })
    expect(calls[0]!.filter_groups).toEqual([
      content_filter,
      build_custom_spine_filter('书'),
    ])
    expect(result.map(candidate => Number(candidate.id))).toEqual(
      Array.from({ length: 50 }, (_, index) => index + 1),
    )
  })

  test('loads the related list by current tag order without a title filter', async () => {
    const current = make_spine_item(1000, '当前书')
    const invalid = makeItemView({ id: itemID(999), title: '损坏书脊' })
    const [first, second, third] = [1, 2, 3].map(id => make_spine_item(id))
    const content_filter: FilterGroup = {
      logic: 'and',
      invert: false,
      rules: [{ name: 'has_tag', input: tagID(88), logic: 'and', invert: false }],
    }
    const calls: Parameters<SpineLibraryListing>[0][] = []
    const list_items: SpineLibraryListing = async payload => {
      calls.push(payload)
      const tag_id = related_tag_input(payload)
      if (tag_id === 7) return [current, first!, invalid, second!]
      if (tag_id === 9) return [second!, third!]
      return []
    }

    const result = await load_related_spine_candidates(
      list_items,
      current.id,
      [tagID(7), tagID(9)],
      content_filter,
    )

    expect(result.map(candidate => Number(candidate.id))).toEqual([1, 2, 3])
    expect(calls.map(payload => related_tag_input(payload))).toEqual([7, 9])
    for (const call of calls) {
      expect(call).toMatchObject({
        sort_by: 'update_date',
        desc: true,
        limit: 100,
      })
      expect(call.filter_groups[0]).toEqual(content_filter)
      expect(call.filter_groups[1]).toEqual(
        build_related_spine_filter(related_tag_input(call) as Tag['id']),
      )
      expect(call.filter_groups.flatMap(group => group.rules).some(rule => rule.name === 'title'))
        .toBe(false)
    }
  })

  test('loads every related page without applying the general 50-row cap', async () => {
    const items = Array.from({ length: 105 }, (_, index) => make_spine_item(index + 1))
    const calls: Parameters<SpineLibraryListing>[0][] = []
    const list_items: SpineLibraryListing = async payload => {
      calls.push(payload)
      return payload.after_id === undefined ? items.slice(0, 100) : items.slice(100)
    }

    const result = await load_related_spine_candidates(
      list_items,
      itemID(1000),
      [tagID(7)],
      null,
    )

    expect(calls.map(call => Number(call.after_id ?? 0))).toEqual([0, 100])
    expect(calls.every(call => call.limit === 100)).toBe(true)
    expect(result).toHaveLength(105)
    expect(result.at(-1)?.id).toBe(itemID(105))
  })

  test('display merge keeps related rows first and de-duplicates by ItemID', () => {
    const ids = [1, 2, 1, 2, 3, 4, 3]
    const items = new Map(ids.map(id => [id, make_spine_item(id)]))
    const candidate = (id: number) => spine_candidate_from_item(items.get(id)!)!
    const merged = merge_spine_library(
      [candidate(1), candidate(2), candidate(1)],
      [candidate(2), candidate(3), candidate(4), candidate(3)],
    )

    expect(merged.related.map(item => Number(item.id))).toEqual([1, 2])
    expect(merged.other.map(item => Number(item.id))).toEqual([3, 4])
  })

  test('copies the spine design deeply so later edits do not touch the source design', () => {
    const design: SpineDesign = {
      thickness: 52,
      background: '#ffffff',
      hide_mr_logo: true,
      hide_item_id: false,
      layers: [{
        kind: 'image',
        source: {
          file_id: 'picture.png' as TextureSource['file_id'],
          width: 100,
          height: 200,
          crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 },
        },
        width: 0.5,
        x: 0.5,
        y: 0.5,
      }],
    }
    const copied = clone_spine_design(design)
    expect(copied).toMatchObject({ hide_mr_logo: true, hide_item_id: false })
    const source_layer = design.layers[0]!
    const copied_layer = copied.layers[0]!
    if (source_layer.kind !== 'image' || copied_layer.kind !== 'image') {
      throw new Error('expected image layers')
    }

    copied.thickness = 80
    copied.hide_mr_logo = false
    copied_layer.x = 0.9
    copied_layer.source.crop.x = 0.7

    expect(design.thickness).toBe(52)
    expect(design.hide_mr_logo).toBe(true)
    expect(copied.hide_item_id).toBe(false)
    expect(source_layer.x).toBe(0.5)
    expect(source_layer.source.crop.x).toBe(0.1)
  })
})
