import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test } from 'vitest'

import Button from '../../src/web/components/Button'
import {
  BUTTON_PRESET_HSL,
  parseHslColor,
  resolveButtonTheme,
  type HslColor,
} from '../../src/web/components/Button/theme'

function markup(props: Record<string, unknown> = {}, children = '按钮') {
  return renderToStaticMarkup(createElement(Button, props, children))
}

describe('Button HSL theme', () => {
  test.each([
    ['hsl(220, 55%, 58%)', { h: 220, s: 55, l: 58 }],
    ['hsl(220 55% 58%)', { h: 220, s: 55, l: 58 }],
    ['HSL(220deg, 55%, 58%)', { h: 220, s: 55, l: 58 }],
    ['hsl(-20, 0%, 100%)', { h: 340, s: 0, l: 100 }],
    ['hsl(390.5 12.5% 33.25%)', { h: 30.5, s: 12.5, l: 33.25 }],
  ])('parses %s', (value, expected) => {
    expect(parseHslColor(value, 'color')).toEqual(expected)
  })

  test.each([
    'white',
    '#fff',
    'rgb(1, 2, 3)',
    'rgba(1, 2, 3, 0.5)',
    'hsla(220, 55%, 58%, 0.5)',
    'hsl(220 55% 58% / 0.5)',
    'hsl(220, 55, 58)',
    'hsl(220rad, 55%, 58%)',
    'hsl(220, 101%, 58%)',
    'hsl(220, 55%, -1%)',
    'var(--color)',
  ])('rejects non-HSL color %s', value => {
    expect(() => parseHslColor(value, 'color')).toThrow()
  })

  test('the primary and danger presets preserve the reference HSL stops', () => {
    const primary = resolveButtonTheme('primary', true)
    expect(primary).toMatchObject({
      gradientTop: 'hsl(209, 66%, 68%)',
      gradientBottom: 'hsl(220, 55%, 58%)',
      borderColor: 'hsl(220, 55%, 48%)',
      fontColor: 'hsl(0, 0%, 100%)',
    })
    expect(primary.boxShadow).toContain('inset 0 1px 0 hsla(0, 0%, 100%, 0.28)')
    expect(primary.boxShadow).toContain('inset 0 -1px 0 hsla(0, 0%, 0%, 0.14)')
    expect(primary.boxShadow).toContain('0 6px 8px -8px hsla(0, 0%, 0%, 0.382)')
    expect(primary.textShadow).toContain('hsla(0, 0%, 0%, 0.382)')

    const danger = resolveButtonTheme('danger', false)
    expect(danger).toMatchObject({
      gradientTop: 'hsl(4, 72%, 62%)',
      gradientBottom: 'hsl(2, 68%, 50%)',
      borderColor: 'hsl(2, 68%, 44%)',
      fontColor: 'hsl(0, 0%, 100%)',
    })
    expect(danger.boxShadow).not.toContain('0 6px 8px -8px')
  })

  test('the normal preset is a light neutral surface with a dark label', () => {
    const normal = resolveButtonTheme('normal', true)
    expect(normal).toMatchObject({
      gradientTop: 'hsl(210, 20%, 98%)',
      gradientBottom: 'hsl(210, 16%, 92%)',
      borderColor: 'hsl(210, 12%, 76%)',
      fontColor: 'hsl(210, 14%, 20%)',
    })
    expect(normal.textShadow).toContain('hsla(0, 0%, 100%, 0.8)')
    expect(normal.boxShadow).toContain('hsla(0, 0%, 100%, 0.9)')
  })

  test('the warning preset uses a yellow gradient with a white label', () => {
    const warning = resolveButtonTheme('warning', true)
    expect(warning).toMatchObject({
      gradientTop: 'hsl(47, 95%, 57%)',
      gradientBottom: 'hsl(42, 90%, 47%)',
      borderColor: 'hsl(37, 84%, 39%)',
      fontColor: 'hsl(0, 0%, 100%)',
    })
    expect(warning.textShadow).toContain('hsla(0, 0%, 0%, 0.382)')
    expect(warning.boxShadow).toContain('0 6px 8px -8px')
    expect(BUTTON_PRESET_HSL.warning).toEqual({
      backgroundColor: 'hsl(42, 90%, 47%)',
      fontColor: 'hsl(0, 0%, 100%)',
    })
  })

  test('custom colors derive top, border, text lighting and pressed tones from HSL', () => {
    const theme = resolveButtonTheme({
      backgroundColor: 'hsl(140, 50%, 40%)',
      fontColor: 'hsl(0, 0%, 100%)',
    }, true)
    expect(theme).toMatchObject({
      gradientTop: 'hsl(140, 54%, 50%)',
      gradientBottom: 'hsl(140, 50%, 40%)',
      borderColor: 'hsl(140, 50%, 28%)',
      fontColor: 'hsl(0, 0%, 100%)',
    })
    expect(theme.pressedShadow).toBe('inset 0 2px 4px hsla(0, 0%, 0%, 0.4)')

    const light = resolveButtonTheme({
      backgroundColor: 'hsl(50, 90%, 94%)',
      fontColor: 'hsl(20, 20%, 15%)',
    }, false)
    expect(light.gradientTop).toBe('hsl(50, 94%, 100%)')
    expect(light.borderColor).toBe('hsl(50, 90%, 82%)')
    expect(light.textShadow).toContain('hsla(0, 0%, 100%, 0.8)')
    expect(light.boxShadow).not.toContain('0 6px 8px -8px')
    expect(light.boxShadow).toContain('hsla(0, 0%, 100%, 0.9)')
  })

  test('invalid preset names and malformed custom themes fail loudly', () => {
    expect(() => resolveButtonTheme('primary' as const, true)).not.toThrow()
    expect(() => resolveButtonTheme('unknown' as never, true)).toThrow()
    expect(() => resolveButtonTheme({ backgroundColor: '#fff' as HslColor, fontColor: 'hsl(0, 0%, 0%)' }, true))
      .toThrow(/color-theme\.backgroundColor/)
    expect(() => resolveButtonTheme({ backgroundColor: 'hsl(0, 0%, 100%)', fontColor: 'white' as HslColor }, true))
      .toThrow(/color-theme\.fontColor/)
  })
})

describe('Button rendering', () => {
  test('renders a native button with the default normal theme, pointer cursor and type=button', () => {
    const html = markup()
    expect(html).toMatch(/^<button[^>]*type="button"/)
    expect(html).toContain('class="app-button"')
    expect(html).toContain('--button-gradient-top:hsl(210, 20%, 98%)')
    expect(html).toContain('--button-font-color:hsl(210, 14%, 20%)')
    expect(html).toContain('cursor:pointer')
    expect(html).not.toContain('disabled=""')
    expect(html).not.toContain('data-active')
  })

  test('forwards native attributes, ref, class name, style and explicit submit type', () => {
    const html = markup({
      type: 'submit',
      name: 'confirm',
      value: 'yes',
      'aria-label': '确认',
      className: 'custom-button',
      style: { marginTop: 12, cursor: 'wait' },
      showShadow: false,
    }, '确认')
    expect(html).toContain('type="submit"')
    expect(html).toContain('name="confirm"')
    expect(html).toContain('value="yes"')
    expect(html).toContain('aria-label="确认"')
    expect(html).toContain('class="app-button custom-button"')
    expect(html).toContain('margin-top:12px')
    expect(html).toContain('margin-top:12px;cursor:pointer')
    expect(html).not.toContain('0 6px 8px -8px')
  })

  test('uses inline cursor for enabled buttons and forces not-allowed while disabled', () => {
    expect(markup({ hoverCursor: 'grab' })).toContain('cursor:grab')
    const disabled = markup({ disabled: true, hoverCursor: 'grab', active: true })
    expect(disabled).toContain('disabled=""')
    expect(disabled).toContain('data-active="true"')
    expect(disabled).toContain('cursor:not-allowed')
    expect(disabled).not.toContain('cursor:grab')
  })

  test('active, showShadow and custom color props become native attributes / CSS variables', () => {
    const html = markup({
      'color-theme': {
        backgroundColor: 'hsl(280, 60%, 52%)',
        fontColor: 'hsl(0, 0%, 100%)',
      },
      active: true,
      showShadow: false,
    })
    expect(html).toContain('data-active="true"')
    expect(html).toContain('--button-gradient-top:hsl(280, 64%, 62%)')
    expect(html).toContain('--button-gradient-bottom:hsl(280, 60%, 52%)')
    expect(html).toContain('--button-border-color:hsl(280, 60%, 40%)')
    expect(html).not.toContain('0 6px 8px -8px')
  })

  test('an invalid custom theme fails during rendering', () => {
    expect(() => markup({
      'color-theme': { backgroundColor: '#336699', fontColor: 'hsl(0, 0%, 100%)' },
    })).toThrow(/只接受 hsl/)
  })

  test('renders the warning preset with yellow stops and a white label', () => {
    const html = markup({ 'color-theme': 'warning' })
    expect(html).toContain('--button-gradient-top:hsl(47, 95%, 57%)')
    expect(html).toContain('--button-gradient-bottom:hsl(42, 90%, 47%)')
    expect(html).toContain('--button-border-color:hsl(37, 84%, 39%)')
    expect(html).toContain('--button-font-color:hsl(0, 0%, 100%)')
  })
})
