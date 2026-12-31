export type HslColor = `hsl(${string})`

export type ButtonPreset = 'primary' | 'danger' | 'warning' | 'normal'

export type ButtonColorTheme =
  | ButtonPreset
  | {
      backgroundColor: HslColor
      fontColor: HslColor
    }

type HslChannels = { h: number; s: number; l: number }

export type ButtonThemeTokens = {
  gradientTop: string
  gradientBottom: string
  borderColor: string
  fontColor: string
  textShadow: string
  boxShadow: string
  pressedShadow: string
}

const NUMBER = '[+-]?(?:(?:\\d+(?:\\.\\d*)?)|(?:\\.\\d+))'
const HUE = `${NUMBER}(?:deg)?`
const PERCENT = `${NUMBER}%`
const COMMA_HSL = new RegExp(
  `^hsl\\(\\s*(${HUE})\\s*,\\s*(${PERCENT})\\s*,\\s*(${PERCENT})\\s*\\)$`,
  'i',
)
const SPACE_HSL = new RegExp(
  `^hsl\\(\\s*(${HUE})\\s+(${PERCENT})\\s+(${PERCENT})\\s*\\)$`,
  'i',
)

const WHITE = 'hsl(0, 0%, 100%)'
const INNER_HIGHLIGHT = 'hsla(0, 0%, 100%, 0.28)'
const INNER_SHADE = 'hsla(0, 0%, 0%, 0.14)'
const INNER_HIGHLIGHT_LIGHT = 'hsla(0, 0%, 100%, 0.9)'
const INNER_SHADE_LIGHT = 'hsla(0, 0%, 0%, 0.08)'
const OUTER_SHADOW = '0 6px 8px -8px hsla(0, 0%, 0%, 0.382)'
const PRESSED_SHADOW = 'inset 0 2px 4px hsla(0, 0%, 0%, 0.4)'

const PRESETS: Readonly<Record<ButtonPreset, {
  top: string
  bottom: string
  border: string
  font: string
}>> = {
  primary: {
    top: 'hsl(209, 66%, 68%)',
    bottom: 'hsl(220, 55%, 58%)',
    border: 'hsl(220, 55%, 48%)',
    font: WHITE,
  },
  danger: {
    top: 'hsl(4, 72%, 62%)',
    bottom: 'hsl(2, 68%, 50%)',
    border: 'hsl(2, 68%, 44%)',
    font: WHITE,
  },
  warning: {
    top: 'hsl(47, 95%, 57%)',
    bottom: 'hsl(42, 90%, 47%)',
    border: 'hsl(37, 84%, 39%)',
    font: WHITE,
  },
  normal: {
    top: 'hsl(210, 20%, 98%)',
    bottom: 'hsl(210, 16%, 92%)',
    border: 'hsl(210, 12%, 76%)',
    font: 'hsl(210, 14%, 20%)',
  },
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value))
}

function normalizeHue(value: number): number {
  return ((value % 360) + 360) % 360
}

function formatNumber(value: number): string {
  const rounded = Math.round(value * 100) / 100
  return String(Object.is(rounded, -0) ? 0 : rounded)
}

function formatHsl({ h, s, l }: HslChannels): string {
  const hue = normalizeHue(h)
  const rounded_hue = Math.round(hue * 100) / 100
  return `hsl(${formatNumber(rounded_hue === 360 ? 0 : rounded_hue)}, ${formatNumber(clampPercent(s))}%, ${formatNumber(clampPercent(l))}%)`
}

export function parseHslColor(value: string, path: string): HslChannels {
  if (typeof value !== 'string') {
    throw new TypeError(`${path} 必须是 hsl() 颜色字符串`)
  }
  const match = COMMA_HSL.exec(value) ?? SPACE_HSL.exec(value)
  if (match === null) {
    throw new TypeError(`${path} 只接受 hsl() 颜色，例如 hsl(220, 55%, 58%)；不支持 hex、rgb、hsla 或 CSS 变量`)
  }
  const hue = Number(match[1]!.replace(/deg$/i, ''))
  const saturation = Number(match[2]!.slice(0, -1))
  const lightness = Number(match[3]!.slice(0, -1))
  if (!Number.isFinite(hue) || !Number.isFinite(saturation) || !Number.isFinite(lightness)) {
    throw new TypeError(`${path} 包含无效的 hsl() 数值`)
  }
  if (saturation < 0 || saturation > 100 || lightness < 0 || lightness > 100) {
    throw new TypeError(`${path} 的饱和度和明度必须在 0% 到 100% 之间`)
  }
  return { h: normalizeHue(hue), s: saturation, l: lightness }
}

function isButtonPreset(theme: string): theme is ButtonPreset {
  return theme === 'primary'
    || theme === 'danger'
    || theme === 'warning'
    || theme === 'normal'
}

function withLighting(
  top: string,
  bottom: string,
  border: string,
  font: string,
  background_lightness: number,
  font_lightness: number,
  show_shadow: boolean,
): ButtonThemeTokens {
  const light_surface = background_lightness > 65
  const top_highlight = light_surface ? INNER_HIGHLIGHT_LIGHT : INNER_HIGHLIGHT
  const bottom_shade = light_surface ? INNER_SHADE_LIGHT : INNER_SHADE
  const box_shadow = [
    `inset 0 1px 0 ${top_highlight}`,
    `inset 0 -1px 0 ${bottom_shade}`,
    ...(show_shadow ? [OUTER_SHADOW] : []),
  ].join(', ')
  return {
    gradientTop: top,
    gradientBottom: bottom,
    borderColor: border,
    fontColor: font,
    textShadow: font_lightness >= 60
      ? '0 -1px 1px hsla(0, 0%, 0%, 0.382)'
      : '0 1px 0 hsla(0, 0%, 100%, 0.8)',
    boxShadow: box_shadow,
    pressedShadow: PRESSED_SHADOW,
  }
}

export function resolveButtonTheme(
  theme: ButtonColorTheme,
  show_shadow: boolean,
): ButtonThemeTokens {
  if (typeof theme === 'string') {
    if (isButtonPreset(theme)) {
      const preset = PRESETS[theme]
      const background = parseHslColor(preset.bottom as HslColor, 'color-theme')
      const font = parseHslColor(preset.font as HslColor, 'color-theme')
      return withLighting(
        preset.top,
        preset.bottom,
        preset.border,
        preset.font,
        background.l,
        font.l,
        show_shadow,
      )
    }
    throw new TypeError('Button color-theme 必须是 primary、danger、warning、normal 或自定义 hsl() 主题')
  }
  if (theme === null || typeof theme !== 'object') {
    throw new TypeError('Button color-theme 必须是预设名称或自定义 hsl() 主题')
  }
  const background = parseHslColor(theme.backgroundColor, 'color-theme.backgroundColor')
  const font = parseHslColor(theme.fontColor, 'color-theme.fontColor')
  const top = formatHsl({
    h: background.h,
    s: background.s + 4,
    l: background.l + 10,
  })
  const bottom = formatHsl(background)
  const border = formatHsl({
    h: background.h,
    s: background.s,
    l: background.l - 12,
  })
  return withLighting(top, bottom, border, formatHsl(font), background.l, font.l, show_shadow)
}

/** Exposed for tests and the component playground. */
export const BUTTON_PRESET_HSL = {
  primary: {
    backgroundColor: 'hsl(220, 55%, 58%)' as HslColor,
    fontColor: 'hsl(0, 0%, 100%)' as HslColor,
  },
  danger: {
    backgroundColor: 'hsl(2, 68%, 50%)' as HslColor,
    fontColor: 'hsl(0, 0%, 100%)' as HslColor,
  },
  warning: {
    backgroundColor: 'hsl(42, 90%, 47%)' as HslColor,
    fontColor: 'hsl(0, 0%, 100%)' as HslColor,
  },
  normal: {
    backgroundColor: 'hsl(210, 16%, 92%)' as HslColor,
    fontColor: 'hsl(210, 14%, 20%)' as HslColor,
  },
} as const
