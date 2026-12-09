import { readFile } from 'node:fs/promises'

const project_root = new URL('../../', import.meta.url)

test('index.html exposes the iOS safe-area viewport', async () => {
  const html = await readFile(new URL('index.html', project_root), 'utf8')
  const viewports = html.match(/<meta[^>]*name=["']viewport["'][^>]*>/gi) ?? []

  expect(viewports).toHaveLength(1)
  expect(viewports[0]).toContain('viewport-fit=cover')
})

test('global CSS defines the four safe-area insets', async () => {
  const css = await readFile(new URL('src/index.css', project_root), 'utf8')

  for (const side of ['top', 'right', 'bottom', 'left']) {
    expect(css).toContain(`--safe-area-${side}: env(safe-area-inset-${side}, 0px)`)
  }
})
