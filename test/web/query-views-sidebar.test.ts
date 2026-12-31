import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, describe, expect, test, vi } from 'vitest'

import { itemID } from '../../src/shared/item'
import QueryViews from '../../src/web/views/QueryViews'
import type { QueryView } from '../../src/web/views/QueryViews/query-view-data'

// DndContext, menus and popovers use client-only effects.
const error_spy = vi.spyOn(console, 'error').mockImplementation(() => {})

afterAll(() => {
  error_spy.mockRestore()
})

function render(props: Record<string, unknown> = {}): string {
  return renderToStaticMarkup(createElement(QueryViews, {
    views: [],
    active_query: { kind: 'listing' },
    active_view_id: null,
    loading: false,
    on_select_view: () => {},
    on_select_home: () => {},
    on_select_viewed: () => {},
    on_select_rank: () => {},
    on_select_tags: () => {},
    on_select_bulk_transform: () => {},
    on_select_import: () => {},
    on_select_preferences: () => {},
    on_add_view: () => {},
    on_delete_view: () => {},
    on_move_view: () => {},
    ...props,
  }))
}

type SidebarRow = {
  name: string
  class_name: string
  classes: string[]
  nav_icon: string | null
  icon_tag: string | null
  opening_tag: string
  html: string
  start: number
}

// QueryViewRow only renders svg/span/button children, so the first closing div
// belongs to the row itself.
function parse_rows(html: string): SidebarRow[] {
  const rows: SidebarRow[] = []
  const row_open = /<div class="(query-view-row[^"]*)"([^>]*)>/g
  let match: RegExpExecArray | null
  while ((match = row_open.exec(html)) !== null) {
    const start = match.index
    const close_index = html.indexOf('</div>', start + match[0].length)
    if (close_index < 0) {
      throw new Error(`unterminated query-view-row at offset ${start}`)
    }
    const row_html = html.slice(start, close_index + '</div>'.length)
    const name_match = row_html.match(/<span class="query-view-name">([^<]*)<\/span>/)
    if (name_match === null) {
      throw new Error(`query-view-row without a name span: ${row_html}`)
    }
    const class_name = match[1]
    const nav_icon_match = match[2].match(/\bdata-nav-icon="([^"]*)"/)
    const icon_tag_match = row_html.match(/<svg class="query-view-icon"[^>]*>/)
    rows.push({
      name: name_match[1],
      class_name,
      classes: class_name.split(/\s+/),
      nav_icon: nav_icon_match === null ? null : nav_icon_match[1],
      icon_tag: icon_tag_match === null ? null : icon_tag_match[0],
      opening_tag: match[0],
      html: row_html,
      start,
    })
  }
  return rows
}

function row_named(rows: SidebarRow[], name: string): SidebarRow {
  const row = rows.find(candidate => candidate.name === name)
  if (row === undefined) {
    throw new Error(`sidebar row not found: ${name}`)
  }
  return row
}

function count_icons(html: string): number {
  return (html.match(/<svg class="query-view-icon"/g) ?? []).length
}

function expect_icon_before_name(row: SidebarRow) {
  expect(row.icon_tag).toMatch(/^<svg class="query-view-icon"[^>]*aria-hidden="true"/)
  const icon_index = row.html.indexOf('<svg class="query-view-icon"')
  const name_index = row.html.indexOf(`<span class="query-view-name">${row.name}</span>`)
  expect(icon_index).toBeGreaterThan(-1)
  expect(name_index).toBeGreaterThan(icon_index)
}

const FIXED_NAV_NAMES = [
  '主页',
  '阅读角',
  '依作者Rank查询',
  '标签管理',
  '批量转换',
  '导入',
  '偏好设置',
]

const FIXED_NAV_ICONS = [
  'home',
  'manga',
  'rank',
  'tags',
  'bulk_transform',
  'import',
  'preferences',
]

describe('component playground sidebar entry', () => {
  test('is shown as a normal page entry when the development callback is provided', () => {
    const html = render({
      component_playground_active: true,
      on_select_component_playground: () => {},
    })
    const rows = parse_rows(html)
    const playground = row_named(rows, '组件展台')
    expect(playground.class_name).toBe('query-view-row active')
    expect(playground.nav_icon).toBe('component_playground')
    expect(playground.html).toContain('<span class="query-view-name">组件展台</span>')
    expect(playground.opening_tag).toContain('aria-current="page"')
    expect(
      rows.filter(row => row.classes.includes('active')).map(row => row.name),
    ).toEqual(['组件展台'])
    expect(playground.start).toBeGreaterThan(row_named(rows, '导入').start)
  })

  test('can be highlighted as the current component page', () => {
    const html = render({
      component_playground_active: false,
      on_select_component_playground: () => {},
    })
    const rows = parse_rows(html)
    const playground = row_named(rows, '组件展台')
    expect(playground.class_name).toBe('query-view-row')
    expect(playground.nav_icon).toBe('component_playground')
    expect(playground.opening_tag).not.toContain('aria-current')
    expect(rows.filter(row => row.classes.includes('active'))).toEqual([])
  })

  test('is omitted without the development callback', () => {
    const html = render()
    expect(html).not.toContain('组件展台')
    expect(html).not.toContain('component-playground')
  })
})

describe('preferences sidebar entry', () => {
  test('is always shown as a normal page entry after import in the main navigation', () => {
    const html = render()
    const rows = parse_rows(html)
    const preferences = row_named(rows, '偏好设置')
    expect(preferences.class_name).toBe('query-view-row')
    expect(preferences.nav_icon).toBe('preferences')
    expect(preferences.html).toContain('<span class="query-view-name">偏好设置</span>')
    expect(preferences.start).toBeGreaterThan(row_named(rows, '导入').start)
    const general_queries_index = html.indexOf('一般查询')
    expect(general_queries_index).toBeGreaterThan(-1)
    expect(preferences.start).toBeLessThan(general_queries_index)
    expect(rows.filter(row => row.classes.includes('active'))).toEqual([])
  })

  test('is shown after the component playground entry when the development callback is provided', () => {
    const rows = parse_rows(render({ on_select_component_playground: () => {} }))
    const import_row = row_named(rows, '导入')
    const playground_row = row_named(rows, '组件展台')
    const preferences_row = row_named(rows, '偏好设置')
    expect(playground_row.start).toBeGreaterThan(import_row.start)
    expect(preferences_row.start).toBeGreaterThan(playground_row.start)
  })

  test('marks the active preferences page', () => {
    const active_rows = parse_rows(render({ preferences_active: true }))
    const active_preferences = row_named(active_rows, '偏好设置')
    expect(active_preferences.class_name).toBe('query-view-row active')
    expect(active_preferences.nav_icon).toBe('preferences')
    expect(active_preferences.opening_tag).toContain('aria-current="page"')
    expect(
      active_rows.filter(row => row.classes.includes('active')).map(row => row.name),
    ).toEqual(['偏好设置'])

    for (const html of [render(), render({ preferences_active: false })]) {
      const rows = parse_rows(html)
      expect(row_named(rows, '偏好设置').class_name).toBe('query-view-row')
      expect(row_named(rows, '偏好设置').opening_tag).not.toContain('aria-current')
      expect(rows.filter(row => row.classes.includes('active'))).toEqual([])
    }
  })

  test('no longer renders the old settings group or sidebar-preferences classes', () => {
    const html = render({
      preferences_active: true,
      on_select_component_playground: () => {},
    })
    expect(html).toContain('偏好设置')
    expect(html).not.toContain('sidebar-preferences')
    expect(html).not.toMatch(/>\s*设置\s*</)
  })
})

describe('main navigation icons', () => {
  test('renders a hidden wireframe icon before every fixed entry name in order', () => {
    const html = render()
    const rows = parse_rows(html)
    expect(rows.map(row => row.name)).toEqual(FIXED_NAV_NAMES)
    expect(rows.map(row => row.nav_icon)).toEqual(FIXED_NAV_ICONS)
    expect(count_icons(html)).toBe(FIXED_NAV_NAMES.length)
    for (const row of rows) {
      expect_icon_before_name(row)
    }
  })

  test('inserts the component playground icon between import and preferences when the development callback is provided', () => {
    const html = render({ on_select_component_playground: () => {} })
    const rows = parse_rows(html)
    expect(rows.map(row => row.name)).toEqual([
      '主页',
      '阅读角',
      '依作者Rank查询',
      '标签管理',
      '批量转换',
      '导入',
      '组件展台',
      '偏好设置',
    ])
    expect(rows.map(row => row.nav_icon)).toEqual([
      'home',
      'manga',
      'rank',
      'tags',
      'bulk_transform',
      'import',
      'component_playground',
      'preferences',
    ])
    expect(count_icons(html)).toBe(rows.length)
    for (const row of rows) {
      expect_icon_before_name(row)
    }
  })

  test('keeps the query-view-row class contract and active state on icon rows', () => {
    const inactive_html = render({ on_select_component_playground: () => {} })
    const inactive_rows = parse_rows(inactive_html)
    expect(inactive_html).not.toContain('has-icon')
    for (const row of inactive_rows) {
      expect(row.class_name).toBe('query-view-row')
      expect(row.classes).toContain('query-view-row')
      expect(row.opening_tag).toContain('role="button"')
      expect(row.opening_tag).toContain('tabindex="0"')
      expect(row.opening_tag).not.toContain('aria-current')
    }

    const preferences_rows = parse_rows(render({ preferences_active: true }))
    const preferences = row_named(preferences_rows, '偏好设置')
    expect(preferences.class_name).toBe('query-view-row active')
    expect(preferences.nav_icon).toBe('preferences')
    expect(preferences.opening_tag).toContain('aria-current="page"')
    expect_icon_before_name(preferences)
    expect(
      preferences_rows.filter(row => row.classes.includes('active')).map(row => row.name),
    ).toEqual(['偏好设置'])

    const playground_rows = parse_rows(render({
      on_select_component_playground: () => {},
      component_playground_active: true,
    }))
    const playground = row_named(playground_rows, '组件展台')
    expect(playground.class_name).toBe('query-view-row active')
    expect(playground.nav_icon).toBe('component_playground')
    expect(playground.opening_tag).toContain('aria-current="page"')
    expect_icon_before_name(playground)
    expect(
      playground_rows.filter(row => row.classes.includes('active')).map(row => row.name),
    ).toEqual(['组件展台'])
  })

  test('does not render icons for custom query views or the create query button', () => {
    const view: QueryView = {
      id: itemID(7),
      name: '未读漫画',
      index: 0,
      listing: {
        desc: true,
        sort_by: 'id',
        value_table: {},
        client_filter_rules: [],
      },
      view_mode: null,
    }
    const html = render({ views: [view] })
    const rows = parse_rows(html)
    expect(rows.map(row => row.name)).toEqual([...FIXED_NAV_NAMES, '未读漫画'])
    expect(rows.map(row => row.nav_icon)).toEqual([...FIXED_NAV_ICONS, null])
    expect(count_icons(html)).toBe(FIXED_NAV_ICONS.length)

    const custom_row = row_named(rows, '未读漫画')
    expect(custom_row.class_name).toBe('query-view-row')
    expect(custom_row.icon_tag).toBeNull()
    expect(custom_row.html).not.toContain('query-view-icon')
    expect(custom_row.html).not.toContain('<svg')

    const add_button = html.match(/<button[^>]*class="query-view-add"[^>]*>[\s\S]*?<\/button>/)?.[0]
    expect(add_button).toBeDefined()
    expect(add_button).toContain('+ 创建查询')
    expect(add_button).not.toContain('query-view-icon')
    expect(add_button).not.toContain('<svg')
  })
})
