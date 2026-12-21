import { remove, sort } from 'ramda'
import { ItemJSONForm, Item, ItemDateFields, ItemID, Item_raw, NullableFileID, constructNewItem, itemID, parseRawItems, unique } from './Item'
import { collectBookTextureFileIds, getBookTexture } from '../../../shared/book-texture'
import { TagID } from './Tag'
import { maxId } from './ID'
import type { FileID } from './File'
import Immutable from 'immutable'
import { AttributeFieldName, AttributeValueType, Attributes } from './Attributes'
import { bisectionCallback } from '../utils/bisection'

export type ItemDateField = 'release_date' | 'create_date' | 'update_date'
export type ItemIndexedField = 'id' | ItemDateField // | 'title'
export type MultiOriginalCache = {
  ids: Immutable.Set<ItemID>
  sorted: Partial<Record<ItemIndexedField, ItemID[]>>
}

export type ItemPool = {
  latest_id: ItemID
  index: Record<ItemIndexedField, ItemID[]>
  map: Immutable.Map<ItemID, Item>
  multi_original_cache: MultiOriginalCache
}

function createMultiOriginalCache(items: Item[]): MultiOriginalCache {
  let ids = Immutable.Set<ItemID>()
  for (const item of items) {
    if (Array.isArray(item.original)) {
      ids = ids.add(item.id)
    }
  }
  return { ids, sorted: {} }
}

function updateMultiOriginalCache(
  cache: MultiOriginalCache,
  item: Item,
): MultiOriginalCache {
  const had = cache.ids.has(item.id)
  const has = Array.isArray(item.original)

  if (had === has) {
    // 父项的日期会变化，旧排序缓存不能继续复用；但旧 pool 需要保持快照语义
    return has ? { ids: cache.ids, sorted: {} } : cache
  } else {
    return {
      ids: has ? cache.ids.add(item.id) : cache.ids.remove(item.id),
      sorted: {},
    }
  }
}

function getItemByIdCertain(map: ItemPool['map'], id: ItemID) {
  return map.get(id) as Item
}

function createDateIndex(prop: keyof ItemDateFields<Date>, map: ItemPool['map'], id_list: ItemID[]) {
  return sort((a_id, b_id) => {
    const a = getItemByIdCertain(map, a_id)
    const b = getItemByIdCertain(map, b_id)
    const a_date = a[prop]
    const b_date = b[prop]
    if (a_date === null) {
      return -1
    } else if (b_date === null) {
      return 1
    } else {
      return (a_date < b_date) ? -1 : 1
    }
  }, id_list)
}

function constructItemIndex(map: ItemPool['map']): ItemPool['index'] {
  const id_list: ItemID[] = []
  for (const item_id of map.keys()) {
    id_list.push(item_id)
  }
  return {
    id: sort((a_id, b_id) => {
      return (a_id < b_id) ? -1 : 1
    }, id_list),
    create_date: createDateIndex('create_date', map, id_list),
    update_date: createDateIndex('update_date', map, id_list),
    release_date: createDateIndex('release_date', map, id_list),
  }
}

export function createItemPool(items: Item[]): ItemPool {
  const map = items.reduce((map, item) => {
    return map.set(item.id, item)
  }, Immutable.Map<ItemID, Item>())
  return {
    latest_id: itemID(maxId(items)),
    index: constructItemIndex(map),
    map,
    multi_original_cache: createMultiOriginalCache(items),
  }
}

function moveToLast(ids: ItemID[], item_id: ItemID) {
  // const idx = ids.indexOf(item_id)
  // if (idx === -1) {
  //   throw new Error('moveToLast: item_id not found')
  // } else {
  //   return (
  //     remove(idx, 1, ids)
  //       .concat(item_id)
  //   )
  // }
  return (
    ids
      .filter(finding_id => finding_id !== item_id)
      .concat(item_id)
  )
}

// 使用二分法
export function insertReleaseDateToIndex(
  prop: keyof ItemDateFields<Date>,
  map: ItemPool['map'],
  id_list: ItemID[],
  insert_id: ItemID,
  insert_date: Date | null
): ItemID[] {
  const insert_date_value = (insert_date === null) ? 0 : insert_date.valueOf()
  const insert_index = bisectionCallback(
    id_list,
    () => insert_date_value,
    (item_id) => {
      const d = getItemByIdCertain(map, item_id)[prop]
      return (d === null) ? 0 : d.valueOf()
    }
  )
  if (insert_index === -1) {
    return [insert_id].concat(id_list)
  } else {
    return [
      ...id_list.slice(0, insert_index + 1),
      insert_id,
      ...id_list.slice(insert_index + 1, id_list.length)
    ]
  }
}

export function addItem(old_pool: ItemPool, create_form: ItemJSONForm): readonly [
  Item,
  ItemPool
] {
  const new_id = (old_pool.latest_id + 1) as ItemID
  const new_item = constructNewItem(new_id, create_form)

  if (Array.isArray(new_item.original)) {
    old_pool = setItemsParent(old_pool, new_item.original, new_item.id)
  }

  let multi_original_cache = old_pool.multi_original_cache
  if (Array.isArray(new_item.original)) {
    multi_original_cache = {
      ids: multi_original_cache.ids.add(new_item.id),
      sorted: {},
    }
  }

  return [
    new_item,
    {
      latest_id: new_id,
      map: old_pool.map.set(new_id, new_item),
      multi_original_cache,
      index: {
        id: old_pool.index.id.concat(new_id),
        create_date: old_pool.index.create_date.concat(new_id),
        update_date: old_pool.index.update_date.concat(new_id),
        release_date: insertReleaseDateToIndex(
          'release_date',
          old_pool.map,
          old_pool.index.release_date,
          new_id,
          new_item.release_date
        )
      }
    }
  ]
}

function removeIndexedFieldItem(index_list: ItemID[], item_id: ItemID): ItemID[] {
  const idx = index_list.indexOf(item_id)
  if (idx === -1) {
    throw new Error(`removeIndexedFieldItem: item_id[id=${item_id}] not found`)
  } else {
    return [
      ...index_list.slice(0, idx),
      ...index_list.slice(idx + 1, index_list.length),
    ]
  }
}

function deleteIndexItem(index: ItemPool['index'], item_id: ItemID): ItemPool['index'] {
  return {
    id: removeIndexedFieldItem(index.id, item_id),
    release_date: removeIndexedFieldItem(index.release_date, item_id),
    update_date: removeIndexedFieldItem(index.update_date, item_id),
    create_date: removeIndexedFieldItem(index.create_date, item_id),
  }
}

export function deleteItem(oldpool: ItemPool, will_del_id: number): ItemPool {
  const found_item = getItemById(oldpool.map, will_del_id)
  if (found_item === null) {
    throw new Error(`removeItem: Item(id=${will_del_id}) not found`)
  }
  else if (found_item.parent) {
    throw new Error(`removeItem: Item(id=${will_del_id}) can't delete because these is a child item`)
  }
  else if (Array.isArray(found_item.original) && (found_item.original.length !== 0)) {
    throw new Error(`removeItem: Item(id=${will_del_id}) can't delete because these parent item has childs`)
  }
  else {
    // oldpool = updateItem(oldpool, found_item.id, { original: null }) // 通过指定original=null来删除子项目
    let multi_original_cache = oldpool.multi_original_cache
    if (multi_original_cache.ids.has(found_item.id)) {
      multi_original_cache = {
        ids: multi_original_cache.ids.remove(found_item.id),
        sorted: {},
      }
    }
    return {
      latest_id: oldpool.latest_id,
      map: oldpool.map.delete(found_item.id),
      index: deleteIndexItem(oldpool.index, found_item.id),
      multi_original_cache,
    }
  }
}

function getItemById(map: ItemPool['map'], id: number): Item | null {
  return map.get(id as ItemID) || null
}

function collectItemAndChildren(
  pool: ItemPool,
  item_id: ItemID,
  seen: Set<ItemID>,
): ItemID[] {
  if (seen.has(item_id)) {
    return []
  }
  seen.add(item_id)

  const item = getItemById(pool.map, item_id)
  if (item === null) {
    throw new Error(`removeItem: Item(id=${item_id}) not found`)
  }

  const ids = [item_id]
  if (Array.isArray(item.original)) {
    for (const child_id of item.original) {
      ids.push(...collectItemAndChildren(pool, child_id, seen))
    }
  }
  return ids
}

export function getItemWithChildrenIDs(
  pool: ItemPool,
  will_del_id: number,
): ItemID[] {
  const found_item = getItemById(pool.map, will_del_id)
  if (found_item === null) {
    throw new Error(`removeItem: Item(id=${will_del_id}) not found`)
  }
  if (found_item.parent) {
    throw new Error(`removeItem: Item(id=${will_del_id}) can't delete because these is a child item`)
  }
  return collectItemAndChildren(pool, found_item.id, new Set())
}

export function deleteItemRecursive(
  oldpool: ItemPool,
  will_del_id: number,
): ItemPool {
  const delete_ids = getItemWithChildrenIDs(oldpool, will_del_id)
  let multi_original_cache = oldpool.multi_original_cache
  if (delete_ids.some(item_id => multi_original_cache.ids.has(item_id))) {
    let ids = multi_original_cache.ids
    for (const item_id of delete_ids) {
      ids = ids.remove(item_id)
    }
    multi_original_cache = { ids, sorted: {} }
  }

  let pool = oldpool
  for (const item_id of delete_ids) {
    pool = {
      latest_id: pool.latest_id,
      map: pool.map.delete(item_id),
      index: deleteIndexItem(pool.index, item_id),
      multi_original_cache,
    }
  }
  return pool
}

function getMapItem(map: ItemPool['map'], id: number) {
  const item = getItemById(map, id)
  if (item === null) {
    throw new Error(`getItem: Item(id=${id}) not found`)
  } else {
    return item
  }
}

export function getItem(pool: ItemPool, id: number): Item {
  return getMapItem(pool.map, id)
}

function setItemParentDirect(
  pool: ItemPool,
  item_id: ItemID,
  parent: Item['parent'],
  update_update_date = true,
): ItemPool {
  const prev_item = getMapItem(pool.map, item_id)
  return changeItem(pool, item_id, { ...prev_item, parent }, update_update_date)
}

function setItemsParent(
  pool: ItemPool,
  child_item_ids: ItemID[],
  parent: Item['parent'],
  update_update_date = true,
): ItemPool {
  let latest_pool = pool
  for (const child_item_id of child_item_ids) {
    latest_pool = setItemParentDirect(
      latest_pool,
      child_item_id,
      parent,
      update_update_date,
    )
  }
  return latest_pool
}

function removeItemsParent(
  pool: ItemPool,
  child_item_ids: ItemID[],
  update_update_date = true,
) {
  return setItemsParent(pool, child_item_ids, null, update_update_date)
}

function updateItemOriginal(
  pool: ItemPool,
  id: ItemID,
  new_original: Item['original'],
  update_update_date = true,
): ItemPool {
  const prev_item = getItem(pool, id)
  const prev_original = prev_item.original

  if (Array.isArray(prev_original)) {
    const removed_pool = changeItem(
      removeItemsParent(pool, prev_original, update_update_date),
      id,
      { ...prev_item, original: null },
      update_update_date,
    )
    return updateItemOriginal(removed_pool, id, new_original, update_update_date)
  } else {
    const new_item = { ...prev_item, original: new_original }

    if (Array.isArray(new_original)) {
      if (new_original.includes(id)) {
        throw new Error('updateItemOriginal: 子项目不能包括自己')
      } else {
        return changeItem(
          setItemsParent(pool, new_original, id, update_update_date),
          id,
          new_item,
          update_update_date,
        )
      }
    } else {
      return changeItem(pool, id, new_item, update_update_date)
    }
  }
}

function changeItem(
  pool: ItemPool,
  will_change_id: ItemID,
  new_item: Item,
  update_update_date = true,
) {
  const found_item = getItemById(pool.map, will_change_id)
  if (found_item === null) {
    throw new Error(`changeItem: Item(id=${will_change_id}) not found`)
  } else {
    const now_date = new Date
    const need_update_release_date = (found_item.release_date !== new_item.release_date)

    const multi_original_cache = updateMultiOriginalCache(
      pool.multi_original_cache,
      new_item,
    )
    return {
      ...pool,
      map: pool.map.set(will_change_id, {
        ...new_item,
        update_date: update_update_date ? now_date : found_item.update_date,
      }),
      multi_original_cache,
      index: {
        ...pool.index,
        update_date: update_update_date
          ? moveToLast(pool.index.update_date, will_change_id)
          : pool.index.update_date,
        release_date: (!need_update_release_date) ? pool.index.release_date : (
          insertReleaseDateToIndex(
            'release_date',
            pool.map,
            removeIndexedFieldItem(pool.index.release_date, found_item.id),
            found_item.id,
            new_item.release_date
          )
        )
      },
    }
  }
}

function updateItemInternal(
  pool: ItemPool,
  id: number,
  updateForm: Partial<ItemJSONForm>,
  update_update_date: boolean,
): ItemPool {
  if (updateForm.parent !== undefined) {
    throw new Error('updateItem: 不能更改parent字段，修改子item的引用请修改父item中的original')
  }

  const found_item = getItemById(pool.map, id)
  if (found_item === null) {
    throw new Error(`updateItem: Item(id=${id}) not found`)
  } else if (updateForm.original !== undefined) {
    const form = { ...updateForm }
    Reflect.deleteProperty(form, 'original')
    return updateItemInternal(
      updateItemOriginal(
        pool,
        itemID(id),
        updateForm.original,
        update_update_date,
      ),
      id,
      form,
      update_update_date,
    )
  } else {
    const update_form_tags = updateForm.tags

    let new_release_date = found_item.release_date
    const need_update_release_date = Reflect.has(updateForm, 'release_date')
    if (need_update_release_date) {
      if (typeof updateForm.release_date === 'string') {
        new_release_date = new Date(updateForm.release_date)
      }
    }

    return changeItem(
      pool,
      found_item.id,
      {
        ...found_item,
        ...updateForm,

        tags: Array.isArray(update_form_tags) ?
          unique(update_form_tags) : found_item.tags,

        release_date: new_release_date,
      },
      update_update_date,
    )
  }
}

export function updateItem(
  pool: ItemPool,
  id: number,
  updateForm: Partial<ItemJSONForm>,
): ItemPool {
  return updateItemInternal(pool, id, updateForm, true)
}

export function updateItemInLock(
  pool: ItemPool,
  id: number,
  updateForm: Partial<ItemJSONForm>,
): ItemPool {
  return updateItemInternal(pool, id, updateForm, false)
}

export function idList2Items(pool: ItemPool, id_list: ItemID[]): Item[] {
  return id_list.map(id => {
    const item = pool.map.get(id)
    if (item === undefined) {
      throw new Error('id_list 含有不存在的 item')
    } else {
      return item
    }
  })
}

function iterateCond<T>(desc: boolean, list: T[], idx: number) {
  if (desc) {
    return idx >= 0
  } else {
    return idx < list.length
  }
}

export function select<T>(
  list: T[],
  direct: -1 | 1,
  start: number,
  limit: number,
  filterCond: (item: T) => boolean
): T[] {
  const new_list: T[] = []
  let found = 0
  const desc = direct === -1

  for (
    let idx = start;
    ((limit === 0) || (found < limit)) && iterateCond(desc, list, idx);
    idx += direct
  ) {
    if (filterCond(list[idx])) {
      found += 1
      new_list.push(list[idx])
    }
  }

  return new_list
}

type FilterRuleName = 'tag_contains' | 'has_tag' | 'search'
export type FilterRuleLogic = Readonly<'and'> | Readonly<'or'>
type DefineFilterRule <R = FilterRuleName, I = never>= {
  name: R
  input: I
  logic: FilterRuleLogic
  use_regexp?: boolean
  invert?: boolean
}

export type ChildCountOperator = '<' | '<=' | '>' | '>=' | '='

export type ChildCountFilterInput = {
  operator: ChildCountOperator
  value: number
}

export type TagMatchCountMode = 'all' | 'none' | 'exactly_one' | 'any'

export type TagMatchCountFilterInput = {
  tags: TagID[]
  mode: TagMatchCountMode
}

export type AttributeObjectMatch = {
  [key: string]: string | number | boolean | null | AttributeObjectMatch
}

export type AttributeObjectMatchInput = {
  attr_name: string
  match: AttributeObjectMatch
}

export type FilterRule =
  // DefineFilterRule<'tag_contains', string> |
  // DefineFilterRule<'search', string> |
  DefineFilterRule<'title', string> |
  DefineFilterRule<'has_multi_original', null> |
  DefineFilterRule<'is_child_item', null> |
  DefineFilterRule<'parent', null | ItemID> |
  DefineFilterRule<'has_tag', TagID> |
  DefineFilterRule<'empty_tag', null> |
  DefineFilterRule<'tag_match_count', TagMatchCountFilterInput> |
  DefineFilterRule<'empty_release_date', null> |
  DefineFilterRule<'attribute_equal', {
    name: AttributeFieldName,
    value: AttributeValueType
  }> |
  DefineFilterRule<'attribute_exists', AttributeFieldName> |
  DefineFilterRule<'child_count', ChildCountFilterInput> |
  DefineFilterRule<'attribute_object_match', AttributeObjectMatchInput> |
  DefineFilterRule<'date_range', {
    field: ItemDateField
    start_date: string | null
    end_date: string | null
  }> |
  DefineFilterRule<'__tagname_contains', string> |
  DefineFilterRule<'__tagname_equal', string> |
  DefineFilterRule<'__custom_predicate', (item: Item) => boolean>

type FilterRules = Array<FilterRule>
export type FilterGroup = {
  logic: FilterRuleLogic
  invert: boolean
  rules: FilterRules
}

function compareAttribute(
  attributes: Attributes,
  name: string,
  value: AttributeValueType
) {
  if (!Reflect.has(attributes, name)) {
    return false
  } else {
    const attr_value = attributes[name]
    if (Array.isArray(value)) {
      if (!Array.isArray(attr_value)) {
        return false
      } else if (attr_value.length !== value.length) {
        return false
      } else {
        return attr_value.every((_, idx) => {
          return attr_value[idx] === value[idx]
        })
      }
    } else {
      return value === attr_value
    }
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function matchAttributeObject(
  actual: unknown,
  match: AttributeObjectMatch,
): boolean {
  if (!isPlainObject(actual) || !isPlainObject(match)) {
    return false
  }
  const entries = Object.entries(match)
  if (entries.length === 0) {
    return false
  }

  for (const [key, expected] of entries) {
    if (!Object.prototype.hasOwnProperty.call(actual, key)) {
      return false
    }
    const value = actual[key]
    if (expected === null) {
      if (value !== null) {
        return false
      }
    } else if (typeof expected === 'string') {
      if (typeof value !== 'string' || value !== expected) {
        return false
      }
    } else if (typeof expected === 'boolean') {
      if (typeof value !== 'boolean' || value !== expected) {
        return false
      }
    } else if (typeof expected === 'number') {
      if (
        !Number.isFinite(expected) ||
        typeof value !== 'number' ||
        value !== expected
      ) {
        return false
      }
    } else if (isPlainObject(expected)) {
      if (!matchAttributeObject(value, expected as AttributeObjectMatch)) {
        return false
      }
    } else {
      return false
    }
  }
  return true
}

function matchChildCount(
  count: number,
  input: ChildCountFilterInput,
): boolean {
  if (
    !isPlainObject(input) ||
    typeof input.value !== 'number' ||
    !Number.isFinite(input.value)
  ) {
    return false
  }
  switch (input.operator) {
    case '<': return count < input.value
    case '<=': return count <= input.value
    case '>': return count > input.value
    case '>=': return count >= input.value
    case '=': return count === input.value
    default: return false
  }
}

function rulePredicate(rule: FilterRule, item: Item): boolean {
  if (rule.name === 'title') {
    return item.title.includes(rule.input)
  } else if (rule.name === 'has_multi_original') {
    return Array.isArray(item.original)
  } else if (rule.name === 'is_child_item') {
    return Boolean(item.parent)
  } else if (rule.name === 'parent') {
    return rule.input === item.parent
  } else if (rule.name === 'has_tag') {
    return item.tags.includes(rule.input)
  } else if (rule.name === 'empty_tag') {
    return item.tags.length === 0
  } else if (rule.name === 'tag_match_count') {
    return matchesTagMatchCount(
      item.tags,
      new Set(rule.input.tags),
      rule.input.mode,
    )
  } else if (rule.name === 'empty_release_date') {
    return item.release_date === null
  } else if (rule.name === 'attribute_equal') {
    return compareAttribute(item.attributes, rule.input.name, rule.input.value)
  } else if (rule.name === 'attribute_exists') {
    return Reflect.has(item.attributes, rule.input)
  } else if (rule.name === 'child_count') {
    if (!Array.isArray(item.original)) {
      return false
    }
    return matchChildCount(item.original.length, rule.input)
  } else if (rule.name === 'attribute_object_match') {
    if (
      !isPlainObject(rule.input) ||
      typeof rule.input.attr_name !== 'string' ||
      !isPlainObject(rule.input.match)
    ) {
      return false
    }
    return matchAttributeObject(
      item.attributes[rule.input.attr_name],
      rule.input.match as AttributeObjectMatch,
    )
  } else if (rule.name === 'date_range') {
    const { field, start_date, end_date } = rule.input
    if (start_date === null && end_date === null) {
      return true
    }
    const item_date = item[field]
    if (item_date === null) {
      return false
    }
    const item_timestamp = item_date.valueOf()
    if (Number.isNaN(item_timestamp)) {
      return false
    }
    if (start_date !== null) {
      const start_timestamp = Date.parse(start_date)
      if (!Number.isFinite(start_timestamp) || item_timestamp < start_timestamp) {
        return false
      }
    }
    if (end_date !== null) {
      const end_timestamp = Date.parse(end_date)
      if (!Number.isFinite(end_timestamp) || item_timestamp > end_timestamp) {
        return false
      }
    }
    return true
  } else if (rule.name === '__custom_predicate') {
    return rule.input(item)
  } else {
    throw new Error(`unknown filter rule: ${JSON.stringify(rule)}`)
  }
}

export function matchesTagMatchCount(
  item_tags: readonly TagID[],
  selected_tags: ReadonlySet<TagID>,
  mode: TagMatchCountMode,
): boolean {
  let match_count = 0
  for (const tag_id of item_tags) {
    if (selected_tags.has(tag_id)) {
      match_count += 1
    }
  }
  if (mode === 'all') {
    return match_count === selected_tags.size
  }
  if (mode === 'none') {
    return match_count === 0
  }
  if (mode === 'exactly_one') {
    return match_count === 1
  }
  if (mode === 'any') {
    return match_count > 0
  }
  return false
}

function groupPredicate(filter_group: FilterGroup, item: Item): boolean {
  let any = true

  for (const rule of filter_group.rules) {
    const check_result = rulePredicate(rule, item)
    const inverted = rule.invert ? (!check_result) : check_result
    if (rule.logic === 'and') {
      if (inverted !== true) {
        return false
      }
    } else {
      if (inverted === true) {
        return true
      } else {
        any = false
      }
    }
  }

  return any
}

export function ItemFilterCond(filter_groups: FilterGroup[]): (item: Item) => boolean {
  return (item) => {
    let any = true

    for (const group of filter_groups) {
      const check_result = groupPredicate(group, item)
      const inverted = group.invert ? (!check_result) : check_result
      if (group.logic === 'and') {
        if (inverted !== true) {
          return false
        }
      } else {
        if (inverted === true) {
          return true
        } else {
          any = false
        }
      }
    }

    return any
  }
}

function hasRequiredMultiOriginal(filter_groups: FilterGroup[]): boolean {
  for (const group of filter_groups) {
    if (group.logic !== 'and') {
      // 非 AND 组可能直接命中，后续的 required 条件不一定被检查
      return false
    }
    if (group.invert) {
      continue
    }

    let can_short_circuit = false
    for (const rule of group.rules) {
      // groupPredicate 把任何非 and 规则都当作 OR 处理
      if (rule.logic !== 'and') {
        can_short_circuit = true
        continue
      }
      if (
        !can_short_circuit &&
        rule.name === 'has_multi_original' &&
        rule.invert !== true
      ) {
        return true
      }
    }
  }
  return false
}

function compareMultiOriginalItems(
  a_id: ItemID,
  b_id: ItemID,
  sort_by: ItemIndexedField,
  map: ItemPool['map'],
): number {
  if (sort_by === 'id') {
    return a_id - b_id
  }

  const a_date = getMapItem(map, a_id)[sort_by]
  const b_date = getMapItem(map, b_id)[sort_by]
  if (a_date === null) {
    return b_date === null ? a_id - b_id : -1
  } else if (b_date === null) {
    return 1
  } else {
    const a_value = a_date.valueOf()
    const b_value = b_date.valueOf()
    if (a_value === b_value) {
      return a_id - b_id
    } else {
      return a_value < b_value ? -1 : 1
    }
  }
}

function getMultiOriginalSortedIds(
  item_pool: ItemPool,
  sort_by: ItemIndexedField,
): ItemID[] {
  const cache = item_pool.multi_original_cache
  const cached = cache.sorted[sort_by]
  if (cached !== undefined) {
    return cached
  }
  const ids = Array.from(cache.ids)
  ids.sort((a, b) => compareMultiOriginalItems(a, b, sort_by, item_pool.map))
  cache.sorted[sort_by] = ids
  return ids
}

export function listingItemSimple(
  item_pool: ItemPool,
  sort_by: keyof ItemPool['index'],
  after_id: ItemID | undefined,
  limit: number,
  desc: boolean = false,
  filter_rules: FilterRule[]
): ItemID[] {
  return listingItemAdvanced(item_pool, sort_by, after_id, limit, desc, [{
    invert: false,
    logic: 'and',
    rules: filter_rules
  }])
}

export function listingItemAdvanced(
  item_pool: ItemPool,
  sort_by: keyof ItemPool['index'],
  after_id: ItemID | undefined,
  limit: number,
  desc: boolean = false,
  filter_groups: FilterGroup[],
  extra_condition?: (item: Item) => boolean,
): ItemID[] {
  const id_list = hasRequiredMultiOriginal(filter_groups)
    ? getMultiOriginalSortedIds(item_pool, sort_by)
    : item_pool.index[sort_by]

  const base_filter_cond = (
    filter_groups.length === 0
  ) ? (() => true) : ItemFilterCond(filter_groups)
  const filterCond = extra_condition === undefined
    ? base_filter_cond
    : (item: Item) => base_filter_cond(item) && extra_condition(item)

  if (id_list.length === 0) {
    return []
  } else if (after_id === undefined) {
    return select(
      id_list,
      desc ? -1 : 1,
      desc ? id_list.length - 1 : 0,
      limit,
      (item_id) => filterCond(getItem(item_pool, item_id))
    )
  } else {
    const after_id_idx = id_list.indexOf(after_id)
    if (after_id_idx === -1) {
      throw new Error(`missing after_id: ${after_id}`)
    } else {
      return select(
        id_list,
        desc ? -1 : 1,
        desc ? (after_id_idx - 1) : (after_id_idx + 1),
        limit,
        (item_id) => filterCond(getItem(item_pool, item_id))
      )
    }
  }
}

export function collectReferencedFileIds(pool: ItemPool): string[] {
  const table = collectReferencedFileIdTable(pool)
  return Object.keys(table).map(key => {
    return table[key]
  }).flat()
}

export function collectReferencedFileIdTable(
  pool: ItemPool,
): {
  cover: Array<NullableFileID>
  original: Array<NullableFileID>
  book_texture: Array<FileID>
} {
  const cover_fids: Array<FileID> = []
  const original_fids: Array<FileID> = []
  const book_texture_fids: Array<FileID> = []

  for (const item of pool.map.values()) {
    if (item.cover !== null) {
      cover_fids.push(item.cover)
    }

    if (
      (item.original !== null) &&
      !Array.isArray(item.original)
    ) {
      original_fids.push(item.original)
    }

    const book_texture = getBookTexture(item)
    if (book_texture !== null) {
      book_texture_fids.push(...collectBookTextureFileIds(book_texture))
    }
  }

  return {
    cover: cover_fids,
    original: original_fids,
    book_texture: book_texture_fids,
  }
}
