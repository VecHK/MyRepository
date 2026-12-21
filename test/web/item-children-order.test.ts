import type { ItemID } from '../../src/shared/item'
import {
  insert_child_at_anchor,
  move_child_to_anchor,
  same_item_order,
} from 'web/views/Library/shared/item-children-order'

const ids = (...values: number[]): ItemID[] => values as ItemID[]

describe('child item insertion order', () => {
  it('inserts an external child before its anchor', () => {
    expect(insert_child_at_anchor(ids(1, 2, 3), 9, 2)).toEqual(ids(1, 9, 2, 3))
  })

  it('inserts an external child at the beginning and end', () => {
    expect(insert_child_at_anchor(ids(1, 2, 3), 9, 1)).toEqual(ids(9, 1, 2, 3))
    expect(insert_child_at_anchor(ids(1, 2, 3), 9, null)).toEqual(ids(1, 2, 3, 9))
  })

  it('falls back to the end when the external anchor disappeared', () => {
    expect(insert_child_at_anchor(ids(1, 2), 9, 8)).toEqual(ids(1, 2, 9))
  })

  it('moves a child before an earlier anchor', () => {
    expect(move_child_to_anchor(ids(1, 2, 3, 4), 4, 2)).toEqual(ids(1, 4, 2, 3))
  })

  it('moves a child before a later anchor', () => {
    expect(move_child_to_anchor(ids(1, 2, 3, 4), 2, 4)).toEqual(ids(1, 3, 2, 4))
  })

  it('moves a child to the end', () => {
    expect(move_child_to_anchor(ids(1, 2, 3), 1, null)).toEqual(ids(2, 3, 1))
  })

  it('does not move when the anchor is the child itself', () => {
    expect(move_child_to_anchor(ids(1, 2, 3), 2, 2)).toEqual(ids(1, 2, 3))
  })

  it('falls back to the end when the reorder anchor disappeared', () => {
    expect(move_child_to_anchor(ids(1, 2, 3), 2, 99)).toEqual(ids(1, 3, 2))
  })

  it('compares ID orders', () => {
    expect(same_item_order(ids(1, 2), ids(1, 2))).toBe(true)
    expect(same_item_order(ids(1, 2), ids(2, 1))).toBe(false)
  })
})
