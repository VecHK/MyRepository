import { getThumbTargetSize } from '../../src/server/utils/generate-image'

test('thumb size is based on the shortest image side', () => {
  expect(getThumbTargetSize(1200, 800, 300)).toEqual({
    width: 450,
    height: 300,
  })
  expect(getThumbTargetSize(800, 1200, 300)).toEqual({
    width: 300,
    height: 450,
  })
  expect(getThumbTargetSize(500, 500, 300)).toEqual({
    width: 300,
    height: 300,
  })
})

test('thumb size does not enlarge small images', () => {
  expect(getThumbTargetSize(200, 100, 300)).toEqual({
    width: 200,
    height: 100,
  })
})

test('thumb size rejects invalid dimensions', () => {
  expect(() => getThumbTargetSize(0, 100, 300)).toThrow()
  expect(() => getThumbTargetSize(100, 100, 0)).toThrow()
})
