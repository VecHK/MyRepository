import { ItemJSONForm, Item, Item_raw, itemID } from '../../src/server/legacy/core/Item'
import { ItemPool } from '../../src/server/legacy/core/ItemPool'
import { PoolOperation } from '../../src/server/legacy/core/Pool'
import { Tag } from '../../src/server/legacy/core/Tag'
import { TagPool } from '../../src/server/legacy/core/TagPool'

export function createForm(append: Partial<ItemJSONForm> = {}): ItemJSONForm {
  return {
    title: '',
    tags: [],
    attributes: {},
    cover: null,
    original: null,
    cover_width: 0,
    cover_height: 0,
    parent: null,
    release_date: null,
    ...append
  }
}

export function initPlainRawItem(id: number): Item_raw {
  return {
    ...createForm(),
    id: itemID(id),
    create_date: (new Date).toJSON(),
    update_date: (new Date).toJSON(),
  }
}

export const generateRawItems = (): Item_raw[] => {
  return [
    initPlainRawItem(1),
    initPlainRawItem(2),
    initPlainRawItem(9),
    initPlainRawItem(3),
    initPlainRawItem(4),
  ]
}

export function ItemOperation(p: ItemPool) {
  return PoolOperation<ItemPool, Item>(p, () => {})
}

export function TagOperation(p: TagPool) {
  return PoolOperation<TagPool, Tag>(p, () => {})
}
