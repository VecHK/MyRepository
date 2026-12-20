import { computeSelectionEditorCenter } from '../../src/web/views/Library/shared/selection-editor-position'

const default_bounds = {
  sidebar_right: 264,
  viewport_width: 1400,
  editor_width: 520,
}

test('single selected item centers the editor on that item', () => {
  expect(computeSelectionEditorCenter(
    [{ left: 600, right: 800 }],
    default_bounds,
  )).toBe(700)
})

test('multiple selected items use the midpoint of the outer span', () => {
  expect(computeSelectionEditorCenter(
    [
      { left: 300, right: 500 },
      { left: 900, right: 1100 },
    ],
    default_bounds,
  )).toBe(700)
  expect(computeSelectionEditorCenter(
    [
      { left: 300, right: 500 },
      { left: 600, right: 800 },
      { left: 900, right: 1100 },
    ],
    default_bounds,
  )).toBe(700)
})

test('the centered editor is clamped between the sidebar and viewport edges', () => {
  expect(computeSelectionEditorCenter(
    [{ left: 100, right: 300 }],
    default_bounds,
  )).toBe(548)

  expect(computeSelectionEditorCenter(
    [{ left: 1250, right: 1390 }],
    default_bounds,
  )).toBe(1116)
})

test('an unavailable measurement falls back to the current centered layout', () => {
  expect(computeSelectionEditorCenter([], default_bounds)).toBeNull()
  expect(computeSelectionEditorCenter(
    [{ left: 100, right: 100 }],
    default_bounds,
  )).toBeNull()
})

test('a viewport too narrow for the margins centers in the available area', () => {
  expect(computeSelectionEditorCenter(
    [{ left: 300, right: 480 }],
    { sidebar_right: 264, viewport_width: 500, editor_width: 200 },
  )).toBe(382)
})
