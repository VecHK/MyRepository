import { vi } from 'vitest'
import type { TextureSource } from '../../src/shared/book-texture'
import { TextureDraftFiles } from '../../src/web/views/Bookshelf/texture-draft-files'
import { defaultSpine, imageLayer } from '../../src/web/views/Bookshelf/spine-layout'

test('only saved artwork uploads and a partial failure retries only the unfinished file', async () => {
  const files = new TextureDraftFiles()
  const upload = vi.fn()
    .mockResolvedValueOnce(Response.json({ id: 'a'.repeat(64) }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ id: 'b'.repeat(64) }))
  vi.stubGlobal('fetch', upload)
  try {
    const discarded = files.add(new File(['cancelled'], 'cancel.png'))
    files.release(discarded)
    await expect(files.resolve(discarded)).rejects.toThrow('已失效')
    const first = files.add(new File(['first'], 'first.png'))
    const second = files.add(new File(['second'], 'second.png'))
    const draft = defaultSpine('Test')
    for (const [index, id] of [first, second, first, 'c'.repeat(64)].entries()) {
      draft.layers.push(imageLayer({
        file_id: id as TextureSource['file_id'], width: 240, height: 320,
        crop: { x: 0.2, y: 0.2, width: 0.4, height: 0.3 },
      }, index))
    }
    expect(upload).not.toHaveBeenCalled()
    await expect(files.resolveSpine(draft)).rejects.toThrow('second.png')
    const saved = await files.resolveSpine(draft)
    expect(saved.layers.flatMap(layer => layer.kind === 'image' ? [layer.source.file_id] : []))
      .toEqual(['a', 'b', 'a', 'c'].map(letter => letter.repeat(64)))
    expect(JSON.stringify(draft)).toContain(first)
    expect(JSON.stringify(saved)).not.toContain('blob:')
    expect(await files.resolveSpine(draft)).toEqual(saved)
    expect(upload.mock.calls.map(([, options]) => options.body.get('file').name))
      .toEqual(['first.png', 'second.png', 'second.png'])
  } finally {
    files.dispose()
    vi.unstubAllGlobals()
  }
})
