import { isApiLikePath } from '../../src/server/legacy/api/paths'

test('API 路径判定', () => {
  expect(isApiLikePath('/action')).toBe(true)
  expect(isApiLikePath('/file')).toBe(true)
  expect(isApiLikePath('/file/1.jpg')).toBe(true)
  expect(isApiLikePath('/files/1.jpg')).toBe(true)
  expect(isApiLikePath('/readfile/1.jpg')).toBe(true)

  expect(isApiLikePath('/')).toBe(false)
  expect(isApiLikePath('/assets/app.js')).toBe(false)
  expect(isApiLikePath('/filesx')).toBe(false)
  expect(isApiLikePath('/action2')).toBe(false)
  expect(isApiLikePath('/index.html')).toBe(false)
})
