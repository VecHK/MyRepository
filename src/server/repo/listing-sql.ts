import type { SQLInputValue } from 'node:sqlite'
import { VIEWED_AT } from '../../shared/attributes'
import { isItemSortField, type ItemSortField } from '../../shared/filter'
import type { V3Database } from '../db'
import { attribute_path, valid_attribute_date, type SqlFilter } from './filter-sql'
import type { ListingAdvancedPayload } from './repository'

type SortKey = {
  terms: string[]
  params: string[]
  valid?: SqlFilter
}

// The cursor and ORDER BY must reverse the entire key, including ties and NULL dates.
function sort_key(field: ItemSortField): SortKey {
  if (!isItemSortField(field)) throw new Error(`unknown sort_by: ${String(field)}`)
  if (field === 'id') return { terms: ['items.id'], params: [] }
  if (typeof field === 'string') {
    const date = `items.${field}`
    return { terms: [`(${date} IS NOT NULL)`, `COALESCE(${date}, 0)`, 'items.id'], params: [] }
  }

  const path = attribute_path(field.name)
  const value = 'json_extract(items.attributes, ?)'
  if (field.name === VIEWED_AT) {
    return { terms: [value, 'items.id'], params: [path], valid: valid_attribute_date(path) }
  }
  // JSON booleans extract as 0/1; rank them separately from actual numbers.
  const type = 'json_type(items.attributes, ?)'
  const group = `CASE ${type} WHEN 'true' THEN 0 WHEN 'false' THEN 0 WHEN 'text' THEN 2 ELSE 1 END`
  return {
    valid: { sql: `${type} IN ('false', 'true', 'integer', 'real', 'text')`, params: [path] },
    terms: [group, value, 'items.id'],
    params: [path, path],
  }
}

export function listing_ids(db: V3Database, filter: SqlFilter, payload: ListingAdvancedPayload): number[] {
  const { sort_by = 'id', after_id, limit, desc } = payload
  const key = sort_key(sort_by)
  const direction = desc ? 'DESC' : 'ASC'
  const order = key.terms.map(term => `${term} ${direction}`).join(', ')
  const where = [filter.sql]
  const params = [...filter.params]
  if (key.valid) {
    where.push(key.valid.sql)
    params.push(...key.valid.params)
  }

  if (after_id !== undefined) {
    // A removed attribute invalidates the saved anchor just like a deleted item.
    const anchor = db.prepare(`SELECT 1 FROM items WHERE id = ? AND (${key.valid?.sql ?? '1'})`)
      .get(after_id, ...(key.valid?.params ?? []) as SQLInputValue[])
    if (!anchor) throw new Error(`missing after_id: ${after_id}`)
    const op = desc ? '<' : '>'
    if (sort_by === 'id') {
      where.push(`items.id ${op} ?`)
      params.push(after_id)
    } else {
      // Compare inside SQLite so large numbers and text keep their exact storage types.
      const tuple = key.terms.join(', ')
      where.push(`(${tuple}) ${op} (SELECT ${tuple} FROM items WHERE id = ?)`)
      params.push(...key.params, ...key.params, after_id)
    }
  }

  const statement = db.prepare(`
    SELECT items.id FROM items WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ?
  `)
  params.push(...key.params, Number.isInteger(limit) && limit > 0 ? limit : -1)
  return statement.all(...params as SQLInputValue[]).map(row => Number(row.id))
}
