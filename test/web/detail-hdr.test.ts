import { describe, expect, it } from 'vitest'
import { supportsHdrDisplay } from '../../src/web/utils/browser'
import { chooseDetailSource } from '../../src/web/components/Detail/hdr'

describe('HDR detail selection', () => {
  const input = {
    from: { left: 0, top: 0, width: 10, height: 10, rotate: 0 },
    thumb: 'thumb',
    src: 'sdr.avif',
    srcHdr: 'hdr.avif',
    width: 100,
    height: 50,
  }

  it('uses HDR only when the display advertises it', () => {
    expect(chooseDetailSource(input, true)).toEqual({
      src: 'hdr.avif',
      fallback_src: 'sdr.avif',
    })
    expect(chooseDetailSource(input, false)).toEqual({
      src: 'sdr.avif',
      fallback_src: null,
    })
  })

  it('uses SDR when there is no HDR file', () => {
    expect(chooseDetailSource({ ...input, srcHdr: null }, true)).toEqual({
      src: 'sdr.avif',
      fallback_src: null,
    })
  })
})

describe('HDR display detection', () => {
  it('reads dynamic-range: high safely', () => {
    expect(supportsHdrDisplay(query => ({ matches: query === '(dynamic-range: high)' }))).toBe(true)
    expect(supportsHdrDisplay(() => ({ matches: false }))).toBe(false)
    expect(supportsHdrDisplay(() => { throw new Error('unavailable') })).toBe(false)
  })
})
