import type { CSSProperties } from 'react'

export type PageBackgroundTheme =
  | 'original'
  | 'paper'
  | 'blue'
  | 'red'
  | 'purple'

export type InkColorTheme = 'original' | 'blue' | 'red' | 'purple'

export type ReaderColorOption<T extends string> = {
  value: T
  label: string
}

export type Rgb = readonly [number, number, number]

export const PAGE_BACKGROUND_OPTIONS: ReadonlyArray<
  ReaderColorOption<PageBackgroundTheme>
> = [
  { value: 'original', label: '原色' },
  { value: 'paper', label: '纸张' },
  { value: 'blue', label: '蓝色' },
  { value: 'red', label: '红色' },
  { value: 'purple', label: '紫色' },
]

export const INK_COLOR_OPTIONS: ReadonlyArray<
  ReaderColorOption<InkColorTheme>
> = [
  { value: 'original', label: '原色' },
  { value: 'blue', label: '蓝色' },
  { value: 'red', label: '红色' },
  { value: 'purple', label: '紫色' },
]

export const DEFAULT_PAGE_BACKGROUND: PageBackgroundTheme = 'original'
export const DEFAULT_INK_COLOR: InkColorTheme = 'original'

export type PageBackgroundPalette = {
  viewer: string
  filter_paper: string
  paper_rgb: Rgb
}

export type InkPalette = {
  color: string
  rgb: Rgb
}

const PAGE_BACKGROUND_PALETTES: Record<
  PageBackgroundTheme,
  PageBackgroundPalette
> = {
  original: {
    viewer: '#000000',
    filter_paper: '#ffffff',
    paper_rgb: [1, 1, 1],
  },
  paper: {
    viewer: '#f3e8d5',
    filter_paper: '#f3e8d5',
    paper_rgb: [0xf3 / 255, 0xe8 / 255, 0xd5 / 255],
  },
  blue: {
    viewer: '#e8eff4',
    filter_paper: '#e8eff4',
    paper_rgb: [0xe8 / 255, 0xef / 255, 0xf4 / 255],
  },
  red: {
    viewer: '#f3e6e1',
    filter_paper: '#f3e6e1',
    paper_rgb: [0xf3 / 255, 0xe6 / 255, 0xe1 / 255],
  },
  purple: {
    viewer: '#eee7f2',
    filter_paper: '#eee7f2',
    paper_rgb: [0xee / 255, 0xe7 / 255, 0xf2 / 255],
  },
}

const INK_PALETTES: Record<InkColorTheme, InkPalette> = {
  original: {
    color: '#1b1712',
    rgb: [0x1b / 255, 0x17 / 255, 0x12 / 255],
  },
  blue: {
    color: '#16324a',
    rgb: [0x16 / 255, 0x32 / 255, 0x4a / 255],
  },
  red: {
    color: '#5a1b22',
    rgb: [0x5a / 255, 0x1b / 255, 0x22 / 255],
  },
  purple: {
    color: '#3b2450',
    rgb: [0x3b / 255, 0x24 / 255, 0x50 / 255],
  },
}

export function isPageBackgroundTheme(
  value: unknown,
): value is PageBackgroundTheme {
  return PAGE_BACKGROUND_OPTIONS.some(option => option.value === value)
}

export function isInkColorTheme(value: unknown): value is InkColorTheme {
  return INK_COLOR_OPTIONS.some(option => option.value === value)
}

export function getPageBackgroundPalette(
  background: PageBackgroundTheme,
): PageBackgroundPalette {
  return PAGE_BACKGROUND_PALETTES[background]
}

export function getInkPalette(ink: InkColorTheme): InkPalette {
  return INK_PALETTES[ink]
}

export function getReaderBackgroundColor(
  background: PageBackgroundTheme,
): string {
  return PAGE_BACKGROUND_PALETTES[background].viewer
}

export function getPageFilterId(
  background: PageBackgroundTheme,
  ink: InkColorTheme,
): string {
  return `reader-color-${background}-${ink}`
}

export function shouldApplyReaderColor(
  background: PageBackgroundTheme,
  ink: InkColorTheme,
): boolean {
  return background !== 'original' || ink !== 'original'
}

export function getPageImageFilterStyle(
  background: PageBackgroundTheme,
  ink: InkColorTheme,
  is_mono_page: boolean,
): CSSProperties | undefined {
  if (!is_mono_page || !shouldApplyReaderColor(background, ink)) {
    return undefined
  }
  return {
    filter: `url(#${getPageFilterId(background, ink)})`,
  }
}
