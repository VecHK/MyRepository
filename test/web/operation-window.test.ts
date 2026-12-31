import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, expect, test, vi } from 'vitest'

import OperationWindow, {
  type OperationWindowProps,
} from '../../src/web/components/OperationWindow'

// SegmentLCDProgress measures its viewport in useLayoutEffect.
const error_spy = vi.spyOn(console, 'error').mockImplementation(() => {})

afterAll(() => {
  error_spy.mockRestore()
})

function render(props: Partial<OperationWindowProps<number>> = {}): string {
  return renderToStaticMarkup(createElement(OperationWindow, {
    title: '正在导出',
    titleRight: '3 / 37 个文件',
    percentage: 8,
    ...props,
  }))
}

test('renders ReactNode title, titleRight and a clamped progress bar', () => {
  const html = render({
    title: createElement('strong', null, '正在导出'),
    titleRight: createElement('span', null, '3 / 37 个文件'),
    percentage: 42.5,
    progressLabel: '导出进度',
  })
  expect(html).toContain(
    'class="operation-window operation-window--without-concurrent-actions"',
  )
  expect(html).toContain('<span class="operation-window-title"><strong>正在导出</strong></span>')
  expect(html).toContain('<span class="operation-window-title-right"><span>3 / 37 个文件</span></span>')
  expect(html).toContain('role="progressbar"')
  expect(html).toContain('aria-label="导出进度"')
  expect(html).toContain('aria-valuemin="0"')
  expect(html).toContain('aria-valuemax="100"')
  expect(html).toContain('aria-valuenow="42.5"')
  expect(html).not.toContain('operation-window-close')
  expect(html).not.toContain('operation-window-concurrency')

  expect(render({ percentage: 180 })).toContain('aria-valuenow="100"')
  expect(render({ percentage: -12 })).toContain('aria-valuenow="0"')
  expect(render({ percentage: Number.NaN })).toContain('aria-valuenow="0"')
})

test('uses the default concurrency label and delegates slider props to TicksSlider', () => {
  const html = render({
    percentage: 60,
    concurrentActions: {
      slider: {
        ticks: [1, 2, 4],
        value: 2,
        onChange: () => {},
        ariaLabel: '测试并发',
      },
    },
  })
  expect(html).toContain('class="operation-window"')
  expect(html).not.toContain('operation-window--without-concurrent-actions')
  expect(html).toContain('<span class="operation-window-concurrency-label">并发量</span>')
  expect(html).toContain('type="range"')
  expect(html).toContain('aria-label="测试并发"')
  expect(html).toContain('max="2"')
  expect(html).toContain('--slider-track-width:140px')
  expect(html).toContain('>1</span>')
  expect(html).toContain('>4</span>')
})

test('passes the custom label and explicit TicksSlider track width', () => {
  const html = render({
    concurrentActions: {
      label: '导出并发',
      slider: {
        ticks: [1, 3, 5],
        value: 3,
        onChange: () => {},
        trackWidth: 220,
      },
    },
  })
  expect(html).toContain('<span class="operation-window-concurrency-label">导出并发</span>')
  expect(html).toContain('--slider-track-width:220px')
})

test('forwards native div props and the optional close button', () => {
  const html = render({
    className: 'export-window',
    id: 'operation',
    role: 'dialog',
    'aria-label': '导出',
    onClose: () => {},
    closeLabel: '取消导出',
  })
  expect(html).toContain(
    'class="operation-window operation-window--without-concurrent-actions export-window"',
  )
  expect(html).toContain('id="operation"')
  expect(html).toContain('role="dialog"')
  expect(html).toContain('aria-label="导出"')
  expect(html).toContain('class="operation-window-close"')
  expect(html).toContain('aria-label="取消导出"')
  expect(html).toContain('title="取消导出"')
})
