import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import LayoutDialog, {
  type LayoutDialogProps,
} from '../../src/web/components/LayoutDialog'

function render(props: LayoutDialogProps = {}): string {
  return renderToStaticMarkup(createElement(
    LayoutDialog,
    props,
    createElement('span', null, '浮层内容'),
  ))
}

test('uses fixed positioning by default', () => {
  const html = render()
  expect(html).toContain('class="layout-dialog layout-dialog--fixed"')
  expect(html).toContain('data-mode="fixed"')
  expect(html).toContain('position:fixed')
  expect(html).toContain('>浮层内容</span>')
})

test('uses absolute positioning in absolute mode', () => {
  const html = render({ mode: 'absolute' })
  expect(html).toContain('class="layout-dialog layout-dialog--absolute"')
  expect(html).toContain('data-mode="absolute"')
  expect(html).toContain('position:absolute')
})

test('merges native div props, className and coordinates while mode owns position', () => {
  const html = render({
    mode: 'absolute',
    className: 'item-rename-popover',
    id: 'rename-dialog',
    role: 'dialog',
    'aria-label': '重新命名',
    style: { top: 18, left: 24, position: 'relative' },
  })
  expect(html).toContain('class="layout-dialog layout-dialog--absolute item-rename-popover"')
  expect(html).toContain('id="rename-dialog"')
  expect(html).toContain('role="dialog"')
  expect(html).toContain('aria-label="重新命名"')
  expect(html).toContain('top:18px')
  expect(html).toContain('left:24px')
  expect(html).toContain('position:absolute')
  expect(html).not.toContain('position:relative')
})

test('rejects an unknown mode at runtime', () => {
  expect(() => render({ mode: 'sticky' as LayoutDialogProps['mode'] }))
    .toThrow(/LayoutDialog mode/)
})
