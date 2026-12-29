import { isAttributeName, MAX_DATE_MS, type AttributeValueType } from '../../shared/attributes'
import { NUMBER_OPERATORS } from '../../shared/filter'
import { isItemKind } from '../../shared/item'
import type {
  AttributeDateInput,
  AttributeNumberInput,
  AttributeObjectMatchInput,
  ChildCountFilterInput,
  DateRange,
  FilterGroup,
  FilterRule,
  ItemDateField,
  TagMatchCountFilterInput,
} from '../../shared/filter'
import type { BulkTagStep } from '../../shared/bulk-transform-steps'
import { SEARCH_FOLD_FUNCTION } from '../search-fold'

/**
 * A parameterized SQLite boolean expression.
 *
 * `sql` only uses `?` placeholders and always evaluates to 0 or 1 (never NULL)
 * when used as a predicate. It references the outer items table as `items`.
 */
export type SqlFilter = {
  sql: string
  params: unknown[]
}

type Fragment = SqlFilter

function literal(value: boolean): Fragment {
  return { sql: value ? '1' : '0', params: [] }
}

function is_literal(fragment: Fragment): boolean {
  return fragment.params.length === 0
    && (fragment.sql === '1' || fragment.sql === '0')
}

/**
 * Turn an expression into a two-valued (0/1) predicate and optionally invert it.
 *
 * SQLite's three-valued logic would make `NOT NULL` stay NULL, while the old
 * JS predicate has already collapsed a missing value to `false` before
 * applying `invert`. Going through CASE preserves that behavior.
 */
function as_boolean(fragment: Fragment, invert: boolean | undefined): Fragment {
  if (is_literal(fragment)) {
    const value = fragment.sql === '1'
    return literal(invert ? !value : value)
  }
  return {
    sql: `CASE WHEN (${fragment.sql}) THEN ${invert ? 0 : 1} ELSE ${invert ? 1 : 0} END`,
    params: fragment.params,
  }
}

function combine(operator: 'AND' | 'OR', left: Fragment, right: Fragment): Fragment {
  return {
    sql: `(${left.sql}) ${operator} (${right.sql})`,
    params: [...left.params, ...right.params],
  }
}

function join_fragments(operator: 'AND' | 'OR', fragments: readonly Fragment[]): Fragment {
  if (fragments.length === 0) {
    return literal(operator === 'AND')
  }
  if (fragments.length === 1) {
    return fragments[0]
  }
  return {
    sql: fragments.map(fragment => `(${fragment.sql})`).join(` ${operator} `),
    params: fragments.flatMap(fragment => fragment.params),
  }
}

// ---------------------------------------------------------------- JSON paths

/**
 * SQLite JSON1 quoted-label path. JSON.stringify gives us exactly the
 * backslash escaping the JSON path parser accepts for `"`/`\`/control chars.
 */
function json_path_label(parent: string, label: string): string {
  const quoted = JSON.stringify(label)
  return `${parent}."${quoted.slice(1, -1)}"`
}

function json_path_index(parent: string, index: number): string {
  return `${parent}[${index}]`
}

export function attribute_path(name: string): string {
  return json_path_label('$', name)
}

// Unbounded attribute dates still require a valid integer timestamp.
export function valid_attribute_date(path: string): SqlFilter {
  // JSON writers may encode a whole millisecond as 1000.0. Match Number.isInteger
  // in the UI while keeping booleans, strings and fractional values out.
  return {
    sql: `json_type(items.attributes, ?) IN ('integer', 'real')
      AND json_extract(items.attributes, ?) BETWEEN ? AND ?
      AND json_extract(items.attributes, ?) = CAST(json_extract(items.attributes, ?) AS INTEGER)`,
    params: [path, path, -MAX_DATE_MS, MAX_DATE_MS, path, path],
  }
}

function is_plain_object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// ------------------------------------------------------------------- helpers

/**
 * Compare one JSON path against a scalar JS value with `===` semantics.
 * Unsupported / non-finite values become a constant false.
 */
function compile_equals_at(path: string, expected: unknown): Fragment {
  if (expected === null) {
    return {
      sql: `json_type(items.attributes, ?) = 'null'`,
      params: [path],
    }
  }
  if (typeof expected === 'string') {
    return {
      sql: `json_type(items.attributes, ?) = 'text' AND json_extract(items.attributes, ?) = ?`,
      params: [path, path, expected],
    }
  }
  if (typeof expected === 'boolean') {
    return {
      sql: `json_type(items.attributes, ?) = '${expected ? 'true' : 'false'}'`,
      params: [path],
    }
  }
  if (typeof expected === 'number') {
    if (!Number.isFinite(expected)) {
      return literal(false)
    }
    return {
      sql: `json_type(items.attributes, ?) IN ('integer', 'real') AND CAST(json_extract(items.attributes, ?) AS REAL) = ?`,
      params: [path, path, expected],
    }
  }
  // Objects can never be strictly equal to a JSON-parsed value.
  return literal(false)
}

function compile_attribute_equal(input: {
  name: string
  value: AttributeValueType
}): Fragment {
  if (!is_plain_object(input)) {
    return literal(false)
  }
  const name = typeof input.name === 'string' ? input.name : String(input.name)
  const path = attribute_path(name)
  const expected = input.value

  if (!Array.isArray(expected)) {
    return compile_equals_at(path, expected)
  }

  const parts: Fragment[] = [
    { sql: `json_type(items.attributes, ?) = 'array'`, params: [path] },
    { sql: `json_array_length(items.attributes, ?) = ?`, params: [path, expected.length] },
  ]

  for (let index = 0; index < expected.length; index += 1) {
    const condition = compile_equals_at(
      json_path_index(path, index),
      expected[index],
    )
    // An array containing an object/array/non-finite number can never match
    // the old strict `===` element comparison.
    if (is_literal(condition) && condition.sql === '0') {
      return literal(false)
    }
    parts.push(condition)
  }

  return join_fragments('AND', parts)
}

function compile_object_match_at(
  actual_path: string,
  match: Record<string, unknown>,
): Fragment | null {
  const entries = Object.entries(match)
  if (entries.length === 0) {
    return null
  }

  const parts: Fragment[] = [{
    sql: `json_type(items.attributes, ?) = 'object'`,
    params: [actual_path],
  }]

  for (const [key, expected] of entries) {
    const path = json_path_label(actual_path, key)
    if (is_plain_object(expected)) {
      const nested = compile_object_match_at(path, expected)
      if (nested === null) {
        return null
      }
      parts.push(nested)
      continue
    }

    const condition = compile_equals_at(path, expected)
    if (is_literal(condition) && condition.sql === '0') {
      return null
    }
    parts.push(condition)
  }

  return join_fragments('AND', parts)
}

function compile_attribute_object_match(input: AttributeObjectMatchInput): Fragment {
  if (!is_plain_object(input)) {
    return literal(false)
  }
  if (typeof input.attr_name !== 'string') {
    return literal(false)
  }
  if (!is_plain_object(input.match)) {
    return literal(false)
  }

  const path = attribute_path(input.attr_name)
  return compile_object_match_at(path, input.match) ?? literal(false)
}

// -------------------------------------------------------------------- rules

function compile_tag_match_count(input: TagMatchCountFilterInput): Fragment {
  if (!is_plain_object(input)) {
    return literal(false)
  }
  const mode = input.mode
  if (
    mode !== 'all'
    && mode !== 'none'
    && mode !== 'exactly_one'
    && mode !== 'any'
  ) {
    return literal(false)
  }
  if (!Array.isArray(input.tags)) {
    return literal(false)
  }

  const selected: unknown[] = [...new Set(input.tags)]
  if (selected.length === 0) {
    return literal(mode === 'all' || mode === 'none')
  }

  // Only numeric ids can occur in item_tags. Non-numeric ids still count
  // toward the Set size used by `all`, but can never match an item tag.
  const numeric = selected.filter(
    (tag): tag is number => typeof tag === 'number' && Number.isFinite(tag),
  )

  if (mode === 'all' && numeric.length !== selected.length) {
    return literal(false)
  }
  if (numeric.length === 0) {
    return literal(mode === 'none')
  }

  const placeholders = numeric.map(() => '?').join(', ')
  const count_sql = `(SELECT COUNT(*) FROM item_tags AS it_tag_match_count WHERE it_tag_match_count.item_id = items.id AND it_tag_match_count.tag_id IN (${placeholders}))`

  if (mode === 'all') {
    return { sql: `${count_sql} = ?`, params: [...numeric, selected.length] }
  }
  if (mode === 'none') {
    return { sql: `${count_sql} = 0`, params: numeric }
  }
  if (mode === 'exactly_one') {
    return { sql: `${count_sql} = 1`, params: numeric }
  }
  return { sql: `${count_sql} > 0`, params: numeric }
}

function compile_child_count(input: ChildCountFilterInput): Fragment {
  if (!is_plain_object(input)) {
    return literal(false)
  }
  if (typeof input.value !== 'number' || !Number.isFinite(input.value)) {
    return literal(false)
  }
  const operator = input.operator
  if (!NUMBER_OPERATORS.includes(operator)) {
    return literal(false)
  }
  return {
    sql: `(SELECT COUNT(*) FROM items AS it_child_count WHERE it_child_count.parent_id = items.id) ${operator} ?`,
    params: [input.value],
  }
}

function compile_attribute_number(input: AttributeNumberInput): Fragment {
  if (!is_plain_object(input) || !isAttributeName(input.name)
    || !NUMBER_OPERATORS.includes(input.operator) || !Number.isFinite(input.value)) return literal(false)
  const path = attribute_path(input.name)
  return {
    sql: `json_type(items.attributes, ?) IN ('integer', 'real') AND json_extract(items.attributes, ?) ${input.operator} ?`,
    params: [path, path, input.value],
  }
}

function compile_attribute_date(input: AttributeDateInput): Fragment {
  if (!is_plain_object(input) || !isAttributeName(input.name)) return literal(false)
  const path = attribute_path(input.name)
  return date_bounds(input, valid_attribute_date(path), { sql: 'json_extract(items.attributes, ?)', params: [path] })
}

function compile_date_range(input: DateRange & { field: ItemDateField }): Fragment {
  if (!is_plain_object(input)) {
    return literal(false)
  }
  const { field, start_date, end_date } = input

  // The old predicate returns true before inspecting the item/field.
  if (start_date === null && end_date === null) {
    return literal(true)
  }

  if (field !== 'release_date' && field !== 'create_date' && field !== 'update_date') {
    throw new Error(`unknown date_range field: ${String(field)}`)
  }

  const column = `items.${field}`
  return date_bounds(input, { sql: `${column} IS NOT NULL`, params: [] }, { sql: column, params: [] })
}

function date_bounds(range: DateRange, valid: Fragment, value: Fragment): Fragment {
  const parts = [valid]
  for (const [operator, date] of [['>=', range.start_date], ['<=', range.end_date]] as const) {
    if (date === null) continue
    const time = typeof date === 'string' ? Date.parse(date) : NaN
    if (!Number.isFinite(time)) return literal(false)
    parts.push({ sql: `${value.sql} ${operator} ?`, params: [...value.params, time] })
  }
  return join_fragments('AND', parts)
}

function compile_tagname_contains(input: string): Fragment {
  // compileFilterGroups special-cased an empty search to "match nothing".
  if (input.length === 0) {
    return literal(false)
  }
  const needle = input.toLowerCase()
  return {
    sql: `EXISTS (SELECT 1 FROM item_tags AS it_tagname_contains JOIN items AS tag_tagname_contains ON tag_tagname_contains.id = it_tagname_contains.tag_id AND tag_tagname_contains.role = 'tag' WHERE it_tagname_contains.item_id = items.id AND instr(tag_tagname_contains.name_key, ?) > 0)`,
    params: [needle],
  }
}

function compile_tagname_equal(input: string): Fragment {
  const needle = input.toLowerCase()
  return {
    sql: `EXISTS (SELECT 1 FROM item_tags AS it_tagname_equal JOIN items AS tag_tagname_equal ON tag_tagname_equal.id = it_tagname_equal.tag_id AND tag_tagname_equal.role = 'tag' WHERE it_tagname_equal.item_id = items.id AND tag_tagname_equal.name_key = ?)`,
    params: [needle],
  }
}

function compile_full_text(input: string): Fragment {
  if (typeof input !== 'string' || input.includes('\0')) throw new Error('全文搜索需要有效文本')
  const terms = new Set(input.split(/\s+/u).filter(Boolean))
  const phrases: string[] = []
  const predicates: Fragment[] = []
  for (const term of terms) {
    if (Array.from(term).length >= 3) {
      // Quote every term as an FTS phrase, including literal operators and quotes.
      phrases.push(`"${term.replaceAll('"', '""')}"`)
    } else {
      predicates.push({
        sql: `instr(lower(items.title), lower(?)) > 0 OR EXISTS (
          SELECT 1 FROM item_texts WHERE item_id = items.id AND instr(lower(content), lower(?)) > 0
        )`,
        params: [term, term],
      })
    }
  }
  if (phrases.length) {
    predicates.unshift({
      sql: 'items.id IN (SELECT rowid FROM item_fts WHERE item_fts MATCH ?)',
      params: [phrases.join(' AND ')],
    })
  }
  return join_fragments('AND', predicates)
}

function compile_rule_predicate(rule: FilterRule): Fragment {
  switch (rule.name) {
    case 'full_text': return compile_full_text(rule.input)
    case 'title': {
      const input = String(rule.input)
      if (rule.ignore_case !== false) {
        return {
          sql: `instr(${SEARCH_FOLD_FUNCTION}(items.title), ${SEARCH_FOLD_FUNCTION}(?)) > 0`,
          params: [input],
        }
      }
      return {
        sql: `instr(items.title, ?) > 0`,
        params: [input],
      }
    }

    case 'has_children': {
      return {
        sql: `EXISTS (SELECT 1 FROM items AS child_has_children WHERE child_has_children.parent_id = items.id)`,
        params: [],
      }
    }

    case 'is_child_item': {
      return { sql: `items.parent_id IS NOT NULL`, params: [] }
    }

    case 'parent': {
      if (rule.input === null) {
        return { sql: `items.parent_id IS NULL`, params: [] }
      }
      if (typeof rule.input === 'number' && Number.isFinite(rule.input)) {
        return { sql: `items.parent_id = ?`, params: [rule.input] }
      }
      return literal(false)
    }

    case 'has_tag': {
      if (typeof rule.input !== 'number' || !Number.isFinite(rule.input)) {
        return literal(false)
      }
      return {
        sql: `EXISTS (SELECT 1 FROM item_tags AS it_has_tag WHERE it_has_tag.item_id = items.id AND it_has_tag.tag_id = ?)`,
        params: [rule.input],
      }
    }

    case 'empty_tag': {
      return {
        sql: `NOT EXISTS (SELECT 1 FROM item_tags AS it_empty_tag WHERE it_empty_tag.item_id = items.id)`,
        params: [],
      }
    }

    case 'tag_match_count': {
      return compile_tag_match_count(rule.input)
    }

    case 'empty_release_date': {
      return { sql: `items.release_date IS NULL`, params: [] }
    }

    case 'kind_equal': {
      return isItemKind(rule.input)
        ? { sql: `items.kind = ?`, params: [rule.input] }
        : literal(false)
    }

    case 'empty_attributes': {
      return { sql: `json(items.attributes) = '{}'`, params: [] }
    }

    case 'attribute_equal': {
      return compile_attribute_equal(rule.input)
    }

    case 'attribute_number_compare':
      return compile_attribute_number(rule.input)

    case 'attribute_date_range':
      return compile_attribute_date(rule.input)

    case 'attribute_exists': {
      return {
        sql: `json_type(items.attributes, ?) IS NOT NULL`,
        params: [attribute_path(String(rule.input))],
      }
    }

    case 'child_count': {
      return compile_child_count(rule.input)
    }

    case 'attribute_object_match': {
      return compile_attribute_object_match(rule.input)
    }

    case 'date_range': {
      return compile_date_range(rule.input)
    }

    case '__tagname_contains': {
      return compile_tagname_contains(rule.input)
    }

    case '__tagname_equal': {
      return compile_tagname_equal(rule.input)
    }

    default: {
      const unknown_rule: unknown = rule
      throw new Error(`unknown filter rule: ${JSON.stringify(unknown_rule)}`)
    }
  }
}

/**
 * Compile a single rule (including its `invert`) to a 0/1 predicate.
 * Its `logic` field is only meaningful inside a FilterGroup.
 */
export function compile_filter_rule_sql(rule: FilterRule): SqlFilter {
  const predicate = compile_rule_predicate(rule)
  // Both the rowid set and the short-term checks are two-valued. Exposing
  // the IN directly lets SQLite seek matching items by primary key.
  if (rule.name === 'full_text' && !rule.invert) return predicate
  return as_boolean(predicate, rule.invert)
}

/**
 * The old groupPredicate loop is a short-circuiting fold with mutable `any`:
 *   - an AND rule that fails returns false immediately;
 *   - a non-AND rule that succeeds returns true immediately;
 *   - otherwise a non-AND rule leaves `any = false`;
 *   - reaching the end returns `any` (true only if there was no non-AND rule).
 *
 * It is NOT `(all AND rules) AND (all OR rules)` because a true OR before a
 * later false AND wins. The recursion below is the exact same state machine
 * (with the current `any` passed down) expressed as a boolean expression.
 */
function compile_rule_sequence(
  rules: readonly FilterRule[],
  index: number,
  any: boolean,
): Fragment {
  if (index >= rules.length) {
    return literal(any)
  }

  const rule = rules[index]
  if (rule.name === 'full_text' && typeof rule.input === 'string' && !rule.input.trim()) {
    return compile_rule_sequence(rules, index + 1, any)
  }
  const predicate = compile_filter_rule_sql(rule)
  const is_and = rule.logic === 'and'
  const rest = compile_rule_sequence(rules, index + 1, is_and ? any : false)

  return is_and
    ? combine('AND', predicate, rest)
    : combine('OR', predicate, rest)
}

/**
 * Compile one FilterGroup (including its `invert` and per-rule logic).
 * The group's own `logic` is applied by compile_filter_groups_sql.
 */
export function compile_filter_group_sql(group: FilterGroup): SqlFilter {
  const predicate = compile_rule_sequence(group.rules, 0, true)
  return group.invert ? as_boolean(predicate, true) : predicate
}

function compile_group_sequence(
  groups: readonly FilterGroup[],
  index: number,
  any: boolean,
): Fragment {
  if (index >= groups.length) {
    return literal(any)
  }

  const group = groups[index]
  const predicate = compile_filter_group_sql(group)
  const is_and = group.logic === 'and'
  const rest = compile_group_sequence(groups, index + 1, is_and ? any : false)

  return is_and
    ? combine('AND', predicate, rest)
    : combine('OR', predicate, rest)
}

/**
 * Compile FilterGroup[] with the same short-circuit / invert behavior as the
 * old ItemFilterCond. An empty list matches every item.
 */
export function compile_filter_groups_sql(filter_groups: FilterGroup[]): SqlFilter {
  const compiled = compile_group_sequence(filter_groups, 0, true)
  // Keep the whole predicate parenthesized so a caller may safely append
  // `AND <keyset condition>` without changing top-level OR precedence.
  return { sql: `(${compiled.sql})`, params: compiled.params }
}

// ---------------------------------------------------------- bulk transform

/**
 * SQL predicate equivalent to bulk_transform_would_change(tags, steps) in
 * src/shared/bulk-transform-steps.ts.
 *
 * The old implementation is an imperative loop with order-sensitive arrays.
 * A correlated recursive CTE replays the same steps over the item's ordered
 * tag ids as a JSON array and compares the final array with the initial one.
 * All step values are bound; only the (trusted) step count is embedded.
 */
export function compile_bulk_transform_would_change_sql(steps: readonly BulkTagStep[]): SqlFilter {
  if (steps.length === 0) {
    return literal(false)
  }

  const row_placeholder = '(?, ?, ?, ?, ?)'
  const rows: string[] = []
  const params: unknown[] = []

  for (let step_index = 0; step_index < steps.length; step_index += 1) {
    const step = steps[step_index]
    rows.push(row_placeholder)
    if (step.kind === 'remove') {
      params.push(step_index, 'remove', step.tag.id, null, null)
    } else if (step.kind === 'append') {
      params.push(step_index, 'append', step.tag.id, null, null)
    } else if (step.kind === 'replace') {
      params.push(
        step_index,
        'replace',
        step.from.id,
        step.to.id,
        step.when_source_missing ?? null,
      )
    } else {
      // apply_bulk_tag_steps ignores unknown kinds, so keep them as no-ops.
      params.push(
        step_index,
        String((step as { kind?: unknown }).kind ?? ''),
        null,
        null,
        null,
      )
    }
  }

  const sql = `EXISTS (
  WITH RECURSIVE
    step(idx, kind, a, b, behavior) AS (
      VALUES ${rows.join(', ')}
    ),
    initial(tags) AS (
      SELECT json_group_array(tag_id)
      FROM (
        SELECT tag_id
        FROM item_tags
        WHERE item_id = items.id
        ORDER BY position
      )
    ),
    sim(idx, tags) AS (
      SELECT 0, tags FROM initial
      UNION ALL
      SELECT
        sim.idx + 1,
        CASE st.kind
          WHEN 'remove' THEN (
            SELECT json_group_array(value)
            FROM (
              SELECT value
              FROM json_each(sim.tags)
              WHERE value <> st.a
              ORDER BY key
            )
          )
          WHEN 'append' THEN CASE
            WHEN EXISTS (SELECT 1 FROM json_each(sim.tags) WHERE value = st.a)
              THEN sim.tags
            ELSE json_insert(sim.tags, '$[#]', CAST(st.a AS INTEGER))
          END
          WHEN 'replace' THEN CASE
            WHEN st.a = st.b THEN sim.tags
            WHEN NOT EXISTS (SELECT 1 FROM json_each(sim.tags) WHERE value = st.a) THEN
              CASE
                WHEN st.behavior = 'append_target'
                  AND NOT EXISTS (SELECT 1 FROM json_each(sim.tags) WHERE value = st.b)
                  THEN json_insert(sim.tags, '$[#]', CAST(st.b AS INTEGER))
                ELSE sim.tags
              END
            WHEN EXISTS (SELECT 1 FROM json_each(sim.tags) WHERE value = st.b) THEN (
              SELECT json_group_array(value)
              FROM (
                SELECT value
                FROM json_each(sim.tags)
                WHERE value <> st.a
                ORDER BY key
              )
            )
          ELSE (
              SELECT json_group_array(
                CASE WHEN value = st.a THEN CAST(st.b AS INTEGER) ELSE value END
              )
              FROM (
                SELECT value
                FROM json_each(sim.tags)
                ORDER BY key
              )
            )
          END
          ELSE sim.tags
        END
      FROM sim
      JOIN step AS st ON st.idx = sim.idx
    )
  SELECT 1
  FROM sim
  WHERE sim.idx = ${steps.length}
    AND sim.tags <> (SELECT tags FROM initial)
)`

  return { sql, params }
}
