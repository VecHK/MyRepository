import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test } from 'vitest'

import FlatButton from '../../src/web/components/FlatButton'

function markup(props: Record<string, unknown> = {}, children = '按钮') {
  return renderToStaticMarkup(createElement(FlatButton, props, children))
}

describe('FlatButton rendering', () => {
  test('renders a solid native button without shadow variables or text shadow', () => {
    const html = markup()
    expect(html).toMatch(/^<button[^>]*type="button"/)
    expect(html).toContain('class="app-flat-button"')
    expect(html).toContain('--flat-button-background:hsl(210, 16%, 92%)')
    expect(html).toContain('--flat-button-border-color:hsl(210, 12%, 76%)')
    expect(html).toContain('--flat-button-font-color:hsl(210, 14%, 20%)')
    expect(html).toContain('--flat-button-pressed-background:hsl(210, 12%, 76%)')
    expect(html).toContain('cursor:pointer')
    expect(html).not.toContain('--button-box-shadow')
    expect(html).not.toContain('--button-text-shadow')
    expect(html).not.toContain('box-shadow')
    expect(html).not.toContain('text-shadow')
    expect(html).not.toContain('disabled=""')
    expect(html).not.toContain('data-active')
  })

  test('uses the solid preset color, including warning, and its derived border', () => {
    const warning = markup({ 'color-theme': 'warning' })
    expect(warning).toContain('--flat-button-background:hsl(42, 90%, 47%)')
    expect(warning).toContain('--flat-button-border-color:hsl(37, 84%, 39%)')
    expect(warning).toContain('--flat-button-font-color:hsl(0, 0%, 100%)')
    expect(warning).toContain('--flat-button-pressed-background:hsl(37, 84%, 39%)')

    const danger = markup({ 'color-theme': 'danger' })
    expect(danger).toContain('--flat-button-background:hsl(2, 68%, 50%)')
    expect(danger).toContain('--flat-button-font-color:hsl(0, 0%, 100%)')
  })

  test('supports custom themes and a borderColor override', () => {
    const custom = markup({
      'color-theme': {
        backgroundColor: 'hsl(140, 50%, 40%)',
        fontColor: 'hsl(0, 0%, 100%)',
      },
    })
    expect(custom).toContain('--flat-button-background:hsl(140, 50%, 40%)')
    expect(custom).toContain('--flat-button-border-color:hsl(140, 50%, 28%)')
    expect(custom).toContain('--flat-button-font-color:hsl(0, 0%, 100%)')

    const overridden = markup({
      'color-theme': 'primary',
      borderColor: 'hsl(220, 55%, 30%)',
    })
    expect(overridden).toContain('--flat-button-background:hsl(220, 55%, 58%)')
    expect(overridden).toContain('--flat-button-border-color:hsl(220, 55%, 30%)')
    expect(overridden).toContain('--flat-button-pressed-background:hsl(220, 55%, 30%)')
    expect(overridden).not.toContain('border-color:hsl(220, 55%, 48%)')
  })

  test('forwards native attributes, ref-style props, class name, style and submit type', () => {
    const html = markup({
      type: 'submit',
      name: 'confirm',
      value: 'yes',
      'aria-label': '确认',
      className: 'custom-flat',
      style: { marginTop: 12, cursor: 'wait' },
      active: true,
    }, '确认')
    expect(html).toContain('type="submit"')
    expect(html).toContain('name="confirm"')
    expect(html).toContain('value="yes"')
    expect(html).toContain('aria-label="确认"')
    expect(html).toContain('class="app-flat-button custom-flat"')
    expect(html).toContain('margin-top:12px')
    expect(html).toContain('data-active="true"')
    expect(html).toContain('cursor:pointer')
  })

  test('outline variant uses a transparent background and a readable border-colored label', () => {
    const normal = markup({ variant: 'outline' })
    expect(normal).toContain('--flat-button-background:transparent')
    expect(normal).toContain('--flat-button-border-color:hsl(210, 12%, 76%)')
    expect(normal).toContain('--flat-button-font-color:hsl(210, 14%, 20%)')
    expect(normal).toContain('--flat-button-active-font-color:hsl(210, 14%, 20%)')
    expect(normal).toContain('--flat-button-pressed-background:hsl(210, 12%, 76%)')

    const primary = markup({ variant: 'outline', 'color-theme': 'primary' })
    expect(primary).toContain('--flat-button-background:transparent')
    expect(primary).toContain('--flat-button-border-color:hsl(220, 55%, 48%)')
    expect(primary).toContain('--flat-button-font-color:hsl(220, 55%, 48%)')
    expect(primary).toContain('--flat-button-active-font-color:hsl(0, 0%, 100%)')
    expect(primary).toContain('--flat-button-pressed-background:hsl(220, 55%, 48%)')

    const warning = markup({ variant: 'outline', 'color-theme': 'warning' })
    expect(warning).toContain('--flat-button-font-color:hsl(37, 84%, 39%)')
  })

  test('outline text follows a darker custom font or border color', () => {
    const light = markup({
      variant: 'outline',
      'color-theme': {
        backgroundColor: 'hsl(50, 90%, 94%)',
        fontColor: 'hsl(20, 20%, 15%)',
      },
    })
    expect(light).toContain('--flat-button-background:transparent')
    expect(light).toContain('--flat-button-border-color:hsl(50, 90%, 82%)')
    expect(light).toContain('--flat-button-font-color:hsl(20, 20%, 15%)')

    const dark_border = markup({
      variant: 'outline',
      'color-theme': 'primary',
      borderColor: 'hsl(220, 55%, 30%)',
    })
    expect(dark_border).toContain('--flat-button-font-color:hsl(220, 55%, 30%)')
    expect(dark_border).toContain('--flat-button-active-font-color:hsl(0, 0%, 100%)')
  })

  test('rejects an unknown variant at runtime', () => {
    expect(() => markup({ variant: 'ghost' })).toThrow(/variant/)
  })

  test('uses inline cursor for enabled buttons and forces not-allowed while disabled', () => {
    expect(markup({ hoverCursor: 'help' })).toContain('cursor:help')
    const disabled = markup({ disabled: true, hoverCursor: 'grab', active: true })
    expect(disabled).toContain('disabled=""')
    expect(disabled).toContain('cursor:not-allowed')
    expect(disabled).not.toContain('cursor:grab')
  })

  test('rejects malformed borderColor and color-theme values', () => {
    expect(() => markup({ borderColor: '#336699' })).toThrow(/borderColor/)
    expect(() => markup({
      'color-theme': { backgroundColor: 'rgb(1, 2, 3)', fontColor: 'hsl(0, 0%, 100%)' },
    })).toThrow(/只接受 hsl/)
  })
})
