import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test } from 'vitest'

import TextButton, {
  resolveTextButtonBurstScale,
} from '../../src/web/components/TextButton'

function markup(props: Record<string, unknown> = {}, children = '文字按钮') {
  return renderToStaticMarkup(createElement(TextButton, props, children))
}

describe('TextButton rendering', () => {
  test('renders a borderless text-only native button without burst elements by default', () => {
    const html = markup()
    expect(html).toMatch(/^<button[^>]*type="button"/)
    expect(html).toContain('class="app-text-button"')
    expect(html).toContain('cursor:pointer')
    expect(html).toContain('>文字按钮</button>')
    expect(html).not.toContain('app-text-button-burst')
    expect(html).not.toContain('--button-')
    expect(html).not.toContain('--flat-button-')
    expect(html).not.toContain('box-shadow')
    expect(html).not.toContain('text-shadow')
    expect(html).not.toContain('disabled=""')
  })

  test('forwards native attributes, class name, style, hover cursor and submit type', () => {
    const html = markup({
      type: 'submit',
      name: 'action',
      value: 'go',
      'aria-label': '执行操作',
      className: 'custom-text',
      style: { color: 'hsl(216, 68%, 42%)', cursor: 'wait' },
      hoverCursor: 'grab',
    }, '执行操作')
    expect(html).toContain('type="submit"')
    expect(html).toContain('name="action"')
    expect(html).toContain('value="go"')
    expect(html).toContain('aria-label="执行操作"')
    expect(html).toContain('class="app-text-button custom-text"')
    expect(html).toContain('color:hsl(216, 68%, 42%)')
    expect(html).toContain('cursor:grab')
  })

  test('keeps children outside of burst overlays in the initial markup', () => {
    const html = markup({
      disabled: true,
      hoverCursor: 'grab',
    }, '保存')
    expect(html).toContain('disabled=""')
    expect(html).toContain('cursor:not-allowed')
    expect(html).not.toContain('cursor:grab')
    expect(html).toContain('>保存</button>')
    expect((html.match(/app-text-button-burst/g) ?? []).length).toBe(0)
  })
})

describe('TextButton burst scale', () => {
  test('stretches the shorter side to the button longest side without proportional scaling', () => {
    expect(resolveTextButtonBurstScale({ width: 100, height: 40 })).toEqual({ x: 1, y: 2.5 })
    expect(resolveTextButtonBurstScale({ width: 40, height: 100 })).toEqual({ x: 2.5, y: 1 })
    expect(resolveTextButtonBurstScale({ width: 60, height: 60 })).toEqual({ x: 1, y: 1 })
  })

  test('keeps both scales at 1 for a zero-sized button', () => {
    expect(resolveTextButtonBurstScale({ width: 0, height: 0 })).toEqual({ x: 1, y: 1 })
    expect(resolveTextButtonBurstScale({ width: 0, height: 36 })).toEqual({ x: 1, y: 1 })
  })
})
