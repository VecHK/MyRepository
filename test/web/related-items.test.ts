import { tagID } from '../../src/server/core/Tag'
import {
  buildRelatedItemsFilterGroups,
  getItemRelatedTagIds,
  hasRelatedTag,
} from '../../src/web/views/Library/shared/related-items'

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
