import {
  DEFAULT_INK_COLOR,
  DEFAULT_PAGE_BACKGROUND,
  INK_COLOR_OPTIONS,
  PAGE_BACKGROUND_OPTIONS,
  getPageFilterId,
  getPageImageFilterStyle,
  getReaderBackgroundColor,
  shouldApplyReaderColor,
} from '../../src/web/components/MangaViewer/reader-color'

test('defines independent page background and ink options', () => {
  expect(DEFAULT_PAGE_BACKGROUND).toBe('original')
  expect(DEFAULT_INK_COLOR).toBe('original')
  expect(PAGE_BACKGROUND_OPTIONS.map(option => option.label)).toEqual([
    '原色', '纸张', '蓝色', '红色', '紫色',
  ])
  expect(INK_COLOR_OPTIONS.map(option => option.label)).toEqual([
    '原色', '蓝色', '红色', '紫色',
  ])
})

test('keeps original mode unfiltered', () => {
  expect(shouldApplyReaderColor('original', 'original')).toBe(false)
  expect(getPageImageFilterStyle('original', 'original', true)).toBeUndefined()
  expect(getReaderBackgroundColor('original')).toBe('#000000')
})

test('filters mono pages for every non-original color selection', () => {
  expect(shouldApplyReaderColor('paper', 'original')).toBe(true)
  expect(shouldApplyReaderColor('original', 'blue')).toBe(true)
  expect(shouldApplyReaderColor('red', 'purple')).toBe(true)

  expect(getPageImageFilterStyle('paper', 'original', true)).toEqual({
    filter: `url(#${getPageFilterId('paper', 'original')})`,
  })
  expect(getPageImageFilterStyle('original', 'blue', true)).toEqual({
    filter: `url(#${getPageFilterId('original', 'blue')})`,
  })
  expect(getPageImageFilterStyle('blue', 'red', true)).toEqual({
    filter: `url(#${getPageFilterId('blue', 'red')})`,
  })
})

test('never filters color pages', () => {
  expect(getPageImageFilterStyle('paper', 'blue', false)).toBeUndefined()
  expect(getPageImageFilterStyle('purple', 'red', false)).toBeUndefined()
})

test('uses the page background as the reader background', () => {
  expect(getReaderBackgroundColor('paper')).toBe('#f3e8d5')
  expect(getReaderBackgroundColor('blue')).toBe('#e8eff4')
  expect(getReaderBackgroundColor('red')).toBe('#f3e6e1')
  expect(getReaderBackgroundColor('purple')).toBe('#eee7f2')
})
