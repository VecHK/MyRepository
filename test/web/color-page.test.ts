import { isColorPixelData } from '../../src/web/components/MangaViewer/color-page'

function pixels(
  width: number,
  height: number,
  fill: (index: number) => [number, number, number, number],
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let index = 0; index < width * height; index += 1) {
    const [r, g, b, a] = fill(index)
    data[index * 4] = r
    data[index * 4 + 1] = g
    data[index * 4 + 2] = b
    data[index * 4 + 3] = a
  }
  return data
}

test('detects grayscale pages as monochrome', () => {
  const data = pixels(10, 10, index => {
    const value = index * 2
    return [value, value, value, 255]
  })
  expect(isColorPixelData(data, 10, 10)).toBe(false)
})

test('detects colored pages', () => {
  const data = pixels(10, 10, () => [220, 40, 40, 255])
  expect(isColorPixelData(data, 10, 10)).toBe(true)
})

test('tolerates a slightly tinted grayscale scan', () => {
  const data = pixels(10, 10, () => [200, 190, 170, 255])
  expect(isColorPixelData(data, 10, 10)).toBe(false)
})

test('ignores transparent and very dark pixels', () => {
  const data = pixels(10, 10, index => (
    index < 90
      ? [220, 20, 20, 0]
      : [30, 20, 20, 255]
  ))
  expect(isColorPixelData(data, 10, 10)).toBe(false)
})

test('a small but meaningful colored region marks a color page', () => {
  const data = pixels(10, 10, index => (
    index < 2
      ? [220, 30, 30, 255]
      : [180, 180, 180, 255]
  ))
  expect(isColorPixelData(data, 10, 10)).toBe(true)
})
