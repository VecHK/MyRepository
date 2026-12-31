import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, describe, expect, test, vi } from 'vitest'

import ComponentPlayground, {
  ComponentPlaygroundView,
  type ComponentPlaygroundId,
} from '../../src/web/views/ComponentPlayground'

// SegmentLCDProgress and MenuSelect use useLayoutEffect, which React warns
// about during server rendering. They are client-only components in the app.
const error_spy = vi.spyOn(console, 'error').mockImplementation(() => {})

afterAll(() => {
  error_spy.mockRestore()
})

function render(id?: ComponentPlaygroundId): string {
  return renderToStaticMarkup(id === undefined
    ? createElement(ComponentPlayground)
    : createElement(ComponentPlaygroundView, { initial_component: id }))
}

const LABELS = [
  'Button',
  'FlatButton',
  'TextButton',
  'Spinner',
  'TabularNumber',
  'LedIndicator',
  'SegmentLCDProgress',
  'TicksSlider',
  'MenuSelect',
  'WindowDialog',
  'LayoutDialog',
  'OperationWindow',
]

describe('component playground', () => {
  test('shows the component list next to the selected component showcase', () => {
    const html = render()
    expect(html).toContain('class="component-playground-view"')
    expect(html).toContain('class="component-playground-list-area"')
    expect(html).toContain('class="component-playground-detail"')
    expect(html).toContain('npm run dev · 仅开发模式')
    expect(html).toContain('<h1>组件展台</h1>')
    expect(html).toContain('组件列表')
    expect((html.match(/class="component-playground-list-item/g) ?? []).length).toBe(LABELS.length)
    for (const label of LABELS) {
      expect(html).toContain(`<span class="component-playground-list-name">${label}</span>`)
    }
    expect((html.match(/class="component-playground-list-item active"/g) ?? []).length).toBe(1)
    expect(html).toContain(
      'class="component-playground-list-item active" aria-current="true"><span class="component-playground-list-name">Button</span>',
    )
    expect(html).toContain('<h2 id="component-playground-detail-title">Button</h2>')
    expect(html).toContain('预设主题')
    expect(html).toContain('交互预览')
    expect(html).not.toContain('aria-label="示例刻度滑块"')
    expect(html).not.toContain('aria-label="示例菜单选项"')
    expect(html).not.toContain('class="playground-range"')
    expect(html).not.toContain('class="playground-leds"')
    expect(html).not.toContain('class="app-flat-button"')
    expect(html).not.toContain('class="app-text-button"')
    expect(html).not.toContain('危险确认')
  })

  test.each<[ComponentPlaygroundId, string, string, string]>([
    ['button', 'Button', '预设主题', 'aria-label="示例菜单选项"'],
    ['flat-button', 'FlatButton', 'class="app-flat-button"', 'class="app-text-button"'],
    ['text-button', 'TextButton', 'class="app-text-button"', 'class="app-flat-button"'],
    ['spinner', 'Spinner', '<h3>加载指示</h3>', 'aria-label="示例刻度滑块"'],
    ['tabular-number', 'TabularNumber', '<h3>等宽数字</h3>', 'class="playground-leds"'],
    ['led-indicator', 'LedIndicator', 'playground-leds', 'class="playground-number"'],
    ['segment-lcd-progress', 'SegmentLCDProgress', 'class="playground-range"', 'aria-label="示例刻度滑块"'],
    ['ticks-slider', 'TicksSlider', 'aria-label="示例刻度滑块"', 'class="playground-range"'],
    ['menu-select', 'MenuSelect', 'aria-label="示例菜单选项"', 'aria-label="示例刻度滑块"'],
    ['window-dialog', 'WindowDialog', '<h3>模态窗口</h3>', 'aria-label="absolute 模式示例浮层"'],
    ['layout-dialog', 'LayoutDialog', '<h3>显示位置与操作栏</h3>', 'aria-label="示例菜单选项"'],
    ['operation-window', 'OperationWindow', '<h3>操作进度窗口</h3>', 'aria-label="示例菜单选项"'],
  ])('selecting %s shows only its showcase', (id, label, marker, absent) => {
    const html = render(id)
    expect(html).toContain(`<h2 id="component-playground-detail-title">${label}</h2>`)
    expect(html).toContain(marker)
    expect(html).not.toContain(absent)
    expect((html.match(/class="component-playground-list-item active"/g) ?? []).length).toBe(1)
    expect(html).toContain(
      `class="component-playground-list-item active" aria-current="true"><span class="component-playground-list-name">${label}</span>`,
    )
  })

  test('shows the 100ms auto-increment jitter comparison and left padding demo', () => {
    const html = render('tabular-number')
    expect((html.match(/这是一个自增演示字段，当前经过了/g) ?? []).length).toBe(3)
    expect(html).toContain('如果不使用等宽字体，显示不断变化的数字的时候，会出现抖动的情况，如：')
    expect(html).toContain('使用了TabularNumber后将会是：')
    expect(html).toContain('还支持padLeft和padChar：')
    expect(html).toContain(
      '这是一个自增演示字段，当前经过了<span class="playground-jitter-number">1</span>毫秒。',
    )
    expect(html).toMatch(
      /这是一个自增演示字段，当前经过了<span style="font-variant-numeric:tabular-nums;white-space:nowrap">1<\/span>毫秒。/,
    )
    expect(html).toMatch(
      /这是一个自增演示字段，当前经过了<span style="font-variant-numeric:tabular-nums;white-space:nowrap">0001<\/span>毫秒。/,
    )
    expect(html).toContain('数值每 100 毫秒自增一次')
    expect(html).toContain('padLeft')
    expect(html).toContain('padChar')
  })

  test('shows rule, effect, slashedZero, minWidth and innerAlign examples', () => {
    const html = render('tabular-number')
    expect(html).toContain('<h3>规则与效果</h3>')
    for (const label of ['rule', 'effect', 'slashedZero', 'minWidth / innerAlign']) {
      expect(html).toContain(`<p class="playground-demo-caption">${label}</p>`)
    }
    expect(html).toContain('commas：')
    expect(html).toContain('direct：')
    expect(html).toContain('padleft：')
    expect(html).toContain('use_font：')
    expect(html).toContain('font-family:ui-monospace')
    expect(html).toContain('font-variant-numeric:tabular-nums slashed-zero')
    expect(html).toContain('min-width:8ch')
    expect(html).toContain('display:inline-block')
    expect(html).toContain('text-align:center')
    expect(html).toContain('text-align:left')
    expect(html).toContain('text-align:right')
  })

  test('shows the TicksSlider current value with TabularNumber minWidth', () => {
    const html = render('ticks-slider')
    expect(html).toContain('当前值：<span')
    expect(html).toContain('min-width:2.5ch')
    expect(html).toContain('text-align:center')
  })

  test('shows LayoutDialog show rules, actions and absolute launcher', () => {
    const html = render('layout-dialog')
    expect(html).toContain('<h3>显示位置与操作栏</h3>')
    expect(html).toContain('<h3>局部容器内的 absolute</h3>')
    expect(html).toContain('<h3>actions 写法</h3>')
    expect(html).toContain('重命名 · center-bottom')
    expect(html).toContain('删除 · show-on-no')
    expect(html).toContain('自动关闭 · auto-close')
    expect(html).toContain('自定义 · custom')
    expect(html).toContain('绝对定位 · absolute')
    expect(html).toContain('showRule')
    expect(html).toContain('anchorPoint')
    expect(html).toContain('actions')
    expect(html).toContain('<code>position</code> 决定左右或上下布局，默认 <code>bottom</code>')
    expect(html).toContain('position: &#x27;right&#x27;')
    expect(html).toContain('每次点击都会追加一个独立实例，不会替换已有浮层')
    expect(html).not.toContain('class="layout-dialog ')
    expect(html).not.toContain('data-show-rule=')
  })

  test('allows the route to control the selected component', () => {
    const html = renderToStaticMarkup(createElement(ComponentPlaygroundView, {
      initial_component: 'button',
      selected_component: 'operation-window',
    }))
    expect(html).toContain('<h2 id="component-playground-detail-title">OperationWindow</h2>')
    expect(html).toContain(
      'class="component-playground-list-item active" aria-current="true"><span class="component-playground-list-name">OperationWindow</span>',
    )
    expect(html).not.toContain('<h2 id="component-playground-detail-title">Button</h2>')
  })

  test('shows OperationWindow progress, custom labels and optional concurrency area', () => {
    const html = render('operation-window')
    expect(html).toContain('<h3>操作进度窗口</h3>')
    expect(html).toContain('<h3>并发区域</h3>')
    expect((html.match(/class="operation-window(?:\s|")/g) ?? []).length).toBe(3)
    expect(html).toContain(
      'class="operation-window operation-window--without-concurrent-actions"',
    )
    expect(html).toContain('class="operation-window-close"')
    expect(html).toContain('aria-label="取消导出"')
    expect(html).toContain('aria-label="导出进度"')
    expect(html).toContain('aria-valuenow="8"')
    expect(html).toContain('>3</span>')
    expect(html).toContain('>37</span>')
    expect(html).toContain('个文件')
    expect(html).toContain(
      '<span class="operation-window-concurrency-label">导出并发</span>',
    )
    expect(html).toContain(
      '<span class="operation-window-concurrency-label">并发量</span>',
    )
    expect(html).toContain('<span class="operation-window-title">批量处理</span>')
    expect(html).toContain('aria-label="批量并发"')
    expect(html).toContain('aria-label="导出并发"')
    expect(html).toContain('当前进度：8%')
    expect(html).toContain('最近结果：尚未操作')
  })

  test('shows the warning preset in Button and FlatButton showcases', () => {
    const button = render('button')
    expect(button).toContain('警告操作')
    expect(button).toContain('--button-gradient-bottom:hsl(42, 90%, 47%)')
    expect(button).toContain('--button-border-color:hsl(37, 84%, 39%)')
    expect(button).toContain('--button-font-color:hsl(0, 0%, 100%)')

    const flat = render('flat-button')
    expect(flat).toContain('--flat-button-background:hsl(42, 90%, 47%)')
    expect(flat).toContain('--flat-button-border-color:hsl(37, 84%, 39%)')
    expect(flat).toContain('--flat-button-font-color:hsl(0, 0%, 100%)')
  })

  test('shows FlatButton borderColor and TextButton click-burst demos', () => {
    const flat = render('flat-button')
    expect(flat).toContain('borderColor 自定义')
    expect(flat).toContain('--flat-button-border-color:hsl(220, 55%, 30%)')
    expect(flat).toContain('透明背景 + 边框')
    expect(flat).toContain('--flat-button-background:transparent')
    expect(flat).toContain('主要操作 · 描边')

    const text = render('text-button')
    expect(text).toContain('点击次数：0')
    expect(text).toContain('prefers-reduced-motion')
    expect(text).toContain('以按钮中心为 transform-origin')
    expect(text).toContain('非等比拉伸到按钮最长边并渐隐')
    expect(text).not.toContain('app-text-button-burst')
  })
})
