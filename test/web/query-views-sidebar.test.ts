import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, describe, expect, test, vi } from 'vitest'

import QueryViews from '../../src/web/views/QueryViews'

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
    on_add_view: () => {},
    on_delete_view: () => {},
    on_move_view: () => {},
    ...props,
  }))
}

describe('component playground sidebar entry', () => {
  test('is shown as a normal page entry when the development callback is provided', () => {
    const html = render({
      component_playground_active: true,
      on_select_component_playground: () => {},
    })
    expect(html).toContain('组件展台')
    expect(html).toContain(
      '<div class="query-view-row active" role="button" tabindex="0"><span class="query-view-name">组件展台</span>',
    )
    const import_index = html.indexOf('<span class="query-view-name">导入</span>')
    const playground_index = html.indexOf('<span class="query-view-name">组件展台</span>')
    expect(import_index).toBeGreaterThan(-1)
    expect(playground_index).toBeGreaterThan(import_index)
  })

  test('can be highlighted as the current component page', () => {
    const html = render({
      component_playground_active: false,
      on_select_component_playground: () => {},
    })
    expect(html).toContain(
      '<div class="query-view-row" role="button" tabindex="0"><span class="query-view-name">组件展台</span>',
    )
  })

  test('is omitted without the development callback', () => {
    const html = render()
    expect(html).not.toContain('组件展台')
    expect(html).not.toContain('component-playground')
  })
})
