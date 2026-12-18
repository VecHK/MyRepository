import { parseRawItem } from '../../src/server/core/Item'
import { tagID } from '../../src/server/core/Tag'
import {
  buildRelatedItemsFilterGroups,
  getItemRelatedTagIds,
  groupRelatedItemsByTag,
  hasRelatedTag,
} from '../../src/web/views/Library/shared/related-items'
import { initPlainRawItem } from '../server/common'

test('keeps only the tags that are marked as related', () => {
  const related_ids = new Set([tagID(9), tagID(13)])
  expect(getItemRelatedTagIds(
    [tagID(4), tagID(9), tagID(7), tagID(13)],
    related_ids,
  )).toEqual([tagID(9), tagID(13)])
  expect(getItemRelatedTagIds([tagID(4), tagID(7)], related_ids)).toEqual([])
  expect(hasRelatedTag([tagID(4), tagID(13)], related_ids)).toBe(true)
  expect(hasRelatedTag([tagID(4), tagID(7)], related_ids)).toBe(false)
})

test('builds one OR filter group with one has_tag rule per related tag', () => {
  expect(buildRelatedItemsFilterGroups([tagID(9), tagID(13)])).toEqual([{
    invert: false,
    logic: 'or',
    rules: [{
      name: 'has_tag',
      input: tagID(9),
      logic: 'or',
      invert: false,
    }, {
      name: 'has_tag',
      input: tagID(13),
      logic: 'or',
      invert: false,
    }],
  }])
})

test('does not build an unrestricted OR group when there are no related tags', () => {
  expect(buildRelatedItemsFilterGroups([])).toEqual([])
})

function item_with_tags(id: number, tags: number[]) {
  return parseRawItem({
    ...initPlainRawItem(id),
    tags: tags.map(tagID),
  })
}

test('groups items by each related tag, preserving order and shared membership', () => {
  const shared = item_with_tags(1, [9, 13])
  const first_only = item_with_tags(2, [9])
  const second_only = item_with_tags(3, [13])

  const groups = groupRelatedItemsByTag(
    [shared, first_only, second_only],
    [tagID(13), tagID(9)],
  )

  expect(groups.map(group => group.tag_id)).toEqual([tagID(13), tagID(9)])
  expect(groups[0].items.map(item => item.id)).toEqual([shared.id, second_only.id])
  expect(groups[1].items.map(item => item.id)).toEqual([shared.id, first_only.id])
})

test('keeps an empty related group', () => {
  expect(groupRelatedItemsByTag(
    [item_with_tags(1, [9])],
    [tagID(9), tagID(13)],
  ).map(group => ({
    tag_id: group.tag_id,
    ids: group.items.map(item => item.id),
  }))).toEqual([{
    tag_id: tagID(9),
    ids: [1],
  }, {
    tag_id: tagID(13),
    ids: [],
  }])
})
