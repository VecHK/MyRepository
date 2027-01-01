import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import { buildBasePath, buildRepositoryIntegrityPath, parseAppRoute } from '../../src/web/app-routes'
import { ItemIdentity } from '../../src/web/views/Library/shared/ItemRawDataDialog'
import RepositoryIntegrityView, { IntegrityReport } from '../../src/web/views/RepositoryIntegrity'
import { makeItemView } from './item-view-fixtures'

test('routes to a standalone, opt-in database report and displays sampled item IDs', () => {
  const path = buildRepositoryIntegrityPath()
  const base = { kind: 'preferences', page: 'integrity' } as const
  expect(buildBasePath(base)).toBe(path)
  expect(parseAppRoute(path, '')).toMatchObject({ kind: 'route', route: { base } })
  const initial = renderToStaticMarkup(createElement(RepositoryIntegrityView, { onBack: vi.fn() }))
  expect(initial).toContain('开始检查')
  expect(initial).toContain('不扫描物理文件')
  const html = renderToStaticMarkup(createElement(IntegrityReport, { report: {
    checked_items: 130,
    issue_count: 2,
    sections: [
      { title: '项目树', count: 0, issues: [] },
      { title: '全文索引', count: 2, issues: [{ item_id: 129, message: '全文索引缺少项目' }] },
    ],
  } }))
  expect(html).toContain('已检查 130 个项目')
  expect(html).toContain('Item #129')
  expect(html).toContain('仅列出前 1 个问题')
  expect(html).toContain('通过')
})

test('shows the canonical global ID, exposes editable aliases and protects system aliases', () => {
  const global_id = '2d5dbe46-e9a1-4b3d-84e7-c6f59587c535'
  const render = (alias: string | null) => renderToStaticMarkup(createElement(ItemIdentity, {
    item: makeItemView({ alias, global_id }), onSaved: vi.fn(),
  }))
  const user = render('user/books')
  expect(user).toContain(global_id)
  expect(user).toContain('value="user/books"')
  expect(user).toContain('保存别名')
  const system = render('sys/repository/options')
  expect(system).toContain('sys/repository/options')
  expect(system).not.toContain('<input')
})
