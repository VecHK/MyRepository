import { menuSelectKey, menuSelectState } from '../../src/web/components/Menu/select-state'

test('a null level selects 全部, while an empty step displays its placeholder', () => {
  const levels = [{ value: null, label: '全部' }, { value: 10, label: '10' }]
  expect(menuSelectState(levels, null, undefined)).toEqual({ active: 0, label: '全部' })
  expect(menuSelectState(levels, 10, null)).toEqual({ active: 0, label: '10' })
  expect(menuSelectState(levels, 10, undefined)).toEqual({ active: 1, label: '10' })
  const steps = [{ value: 'remove', label: '移除标签' }]
  expect(menuSelectState(steps, null, undefined)).toEqual({ active: -1, label: undefined })
})

test('an unset bulk step starts at the first or last option, depending on direction', () => {
  expect(menuSelectKey('ArrowDown', -1, 3, false)).toEqual({ action: 'highlight', index: 0 })
  expect(menuSelectKey('ArrowUp', -1, 3, false)).toEqual({ action: 'highlight', index: 2 })
})

test.each(['Enter', ' '])('%s highlights before confirming an unset step', key => {
  expect(menuSelectKey(key, -1, 3, false)).toEqual({ action: 'highlight', index: 0 })
  expect(menuSelectKey(key, -1, 3, true)).toEqual({ action: 'highlight', index: 0 })
  expect(menuSelectKey(key, 0, 3, true)).toEqual({ action: 'select', index: 0 })
})

test('the first option is selectable when it represents all tbr levels', () => {
  expect(menuSelectKey('Home', 4, 6, true)).toEqual({ action: 'highlight', index: 0 })
  expect(menuSelectKey('ArrowUp', 0, 6, true)).toEqual({ action: 'highlight', index: 0 })
  expect(menuSelectKey('Enter', 0, 6, false)).toEqual({ action: 'highlight', index: 0 })
  expect(menuSelectKey('Enter', 0, 6, true)).toEqual({ action: 'select', index: 0 })
})

test('navigation respects the last option and delegates dismissal to the popup', () => {
  expect(menuSelectKey('End', 0, 3, true)).toEqual({ action: 'highlight', index: 2 })
  expect(menuSelectKey('ArrowDown', 2, 3, true)).toEqual({ action: 'highlight', index: 2 })
  expect(menuSelectKey('Escape', 2, 3, true)).toBeNull()
  expect(menuSelectKey('Enter', -1, 0, false)).toBeNull()
})
