import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, expect, test, vi } from 'vitest'

import LayoutDialog, {
  type LayoutDialogProps,
} from '../../src/web/components/LayoutDialog'

// LayoutDialog measures its anchor and action elements in useLayoutEffect.
const error_spy = vi.spyOn(console, 'error').mockImplementation(() => {})

afterAll(() => {
  error_spy.mockRestore()
})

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
  expect(html).toContain(
    '<div class="layout-dialog-body"><span>浮层内容</span></div>',
  )
  expect(html).toContain('data-body-gap="8"')
  expect(html).toContain('--layout-dialog-body-gap:8px')
  expect(html).not.toContain('layout-dialog-actions')
  expect(html).not.toContain('layout-dialog--center-bottom')
})

test('uses bodyGap for the shared body spacing', () => {
  const custom = render({ bodyGap: 14 })
  expect(custom).toContain('data-body-gap="14"')
  expect(custom).toContain('--layout-dialog-body-gap:14px')
  expect(custom).toContain('class="layout-dialog-body"')

  expect(render({ bodyGap: -6 })).toContain('--layout-dialog-body-gap:0px')
  expect(render({ bodyGap: Number.NaN })).toContain('--layout-dialog-body-gap:8px')
})

test('uses absolute positioning in absolute mode', () => {
  const html = render({ mode: 'absolute' })
  expect(html).toContain('class="layout-dialog layout-dialog--absolute"')
  expect(html).toContain('data-mode="absolute"')
  expect(html).toContain('position:absolute')
})

test('expresses center-bottom and show-on-no show rules', () => {
  const center = render({
    showRule: { scene: 'center-bottom' },
    anchorPoint: { x: 120, y: 80 },
  })
  expect(center).toContain(
    'class="layout-dialog layout-dialog--fixed layout-dialog--center-bottom"',
  )
  expect(center).toContain('data-show-rule="center-bottom"')
  expect(center).toContain('visibility:hidden')

  const on_no = render({
    showRule: { scene: 'show-on-no' },
    anchorPoint: { x: 120, y: 80 },
  })
  expect(on_no).toContain(
    'class="layout-dialog layout-dialog--fixed layout-dialog--show-on-no"',
  )
  expect(on_no).toContain('data-show-rule="show-on-no"')
  expect(on_no).toContain('visibility:hidden')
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

test('renders built-in yes/no and custom actions inside the action bar', () => {
  const html = render({
    actions: {
      scene: 'actions',
      actions: [
        { type: 'yes' },
        { type: 'custom', node: createElement('span', null, '稍后处理') },
        { type: 'no' },
      ],
    },
    onAction: () => {},
    yesLabel: '确认导出',
    noLabel: '取消导出',
  })
  expect(html).toContain('class="layout-dialog-actions"')
  expect(html).toContain('data-actions-scene="actions"')
  expect(html).toContain('data-actions-position="bottom"')
  expect(html).toContain('class="layout-dialog layout-dialog--fixed layout-dialog--actions-bottom"')
  expect(html).toMatch(
    /<div class="layout-dialog-body"><span>浮层内容<\/span><\/div><div class="layout-dialog-actions"/,
  )
  expect(html).toContain('data-layout-dialog-action="yes"')
  expect(html).toContain('data-layout-dialog-action="custom"')
  expect(html).toContain('data-layout-dialog-action="no"')
  expect(html).toContain('layout-dialog-action-button--yes')
  expect(html).toContain('layout-dialog-action-button--no')
  expect(html).toContain('aria-label="确认导出"')
  expect(html).toContain('title="确认导出"')
  expect(html).toContain('aria-label="取消导出"')
  expect(html).toContain('title="取消导出"')
  expect(html).toContain('>✓</button>')
  expect(html).toContain('>✕</button>')
  expect(html).toContain('class="layout-dialog-action-slot" data-layout-dialog-action="custom">'
    + '<span>稍后处理</span></span>')
})

test('built-in action buttons are disabled without an onAction handler', () => {
  const html = render({
    actions: {
      scene: 'actions',
      actions: [{ type: 'yes' }],
    },
  })
  expect(html).toContain('class="layout-dialog-action-button layout-dialog-action-button--yes"')
  expect(html).toContain('aria-label="确认"')
  expect(html).toContain('disabled=""')
})

test('places actions to the right or bottom, defaulting to bottom', () => {
  const right = render({
    actions: {
      scene: 'actions',
      position: 'right',
      actions: [{ type: 'yes' }, { type: 'no' }],
    },
    onAction: () => {},
  })
  expect(right).toContain('data-actions-position="right"')
  expect(right).toContain(
    'class="layout-dialog layout-dialog--fixed layout-dialog--actions-right"',
  )

  const default_bottom = render({
    actions: {
      scene: 'actions',
      actions: [{ type: 'yes' }, { type: 'no' }],
    },
    onAction: () => {},
  })
  expect(default_bottom).toContain('data-actions-position="bottom"')
  expect(default_bottom).toContain(
    'class="layout-dialog layout-dialog--fixed layout-dialog--actions-bottom"',
  )

  const explicit_bottom = render({
    actions: {
      scene: 'actions',
      position: 'bottom',
      actions: [{ type: 'yes' }],
    },
  })
  expect(explicit_bottom).toContain('data-actions-position="bottom"')
  expect(explicit_bottom).toContain('layout-dialog--actions-bottom')
})

test('renders the auto-close countdown ring and its duration', () => {
  const html = render({
    actions: { scene: 'auto-close' },
    autoCloseDurationMs: 2500,
    autoCloseLabel: '即将自动关闭',
  })
  expect(html).toContain('class="layout-dialog-actions"')
  expect(html).toContain('data-actions-scene="auto-close"')
  expect(html).toContain('data-actions-position="bottom"')
  expect(html).toContain(
    'class="layout-dialog layout-dialog--fixed layout-dialog--actions-bottom"',
  )
  expect(html).not.toContain('layout-dialog-action-button')
  expect(html).toContain('class="layout-dialog-auto-close"')
  expect(html).toContain('role="timer"')
  expect(html).toContain('aria-label="即将自动关闭"')
  expect(html).toContain('--layout-dialog-auto-close-duration:2500ms')
  expect(html).toContain('layout-dialog-auto-close-progress')
  expect(html).toContain('pathLength="1"')
  expect(html).toContain('transform="rotate(-90 10 10)"')
})

test('rejects unknown runtime scenes', () => {
  expect(() => render({ mode: 'sticky' as LayoutDialogProps['mode'] }))
    .toThrow(/LayoutDialog mode/)
  expect(() => render({
    showRule: { scene: 'floating' } as unknown as LayoutDialogProps['showRule'],
  })).toThrow(/showRule scene/)
  expect(() => render({
    actions: { scene: 'timer' } as unknown as LayoutDialogProps['actions'],
  })).toThrow(/actions scene/)
  expect(() => render({
    actions: {
      scene: 'actions',
      position: 'left',
      actions: [{ type: 'yes' }],
    } as unknown as LayoutDialogProps['actions'],
  })).toThrow(/actions position/)
})
