import { computeLayoutDialogShowPosition } from 'web/utils/layout-dialog-position'

function rect(left: number, top: number, width: number, height: number) {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
  }
}

describe('LayoutDialog show rules', () => {
  it('puts the bottom center of center-bottom at the anchor point', () => {
    expect(computeLayoutDialogShowPosition({
      scene: 'center-bottom',
      point: { x: 500, y: 400 },
      panel: rect(0, 0, 300, 100),
      viewport: { width: 1200, height: 800 },
    })).toEqual({ left: 350, top: 292 })
  })

  it('flips center-bottom below the point when there is no room above', () => {
    expect(computeLayoutDialogShowPosition({
      scene: 'center-bottom',
      point: { x: 500, y: 80 },
      panel: rect(0, 0, 300, 100),
      viewport: { width: 1200, height: 800 },
    })).toEqual({ left: 350, top: 88 })
  })

  it('puts the center of the no action at the point for show-on-no', () => {
    expect(computeLayoutDialogShowPosition({
      scene: 'show-on-no',
      point: { x: 500, y: 400 },
      panel: rect(0, 0, 300, 100),
      no_action: rect(240, 70, 40, 20),
      viewport: { width: 1200, height: 800 },
    })).toEqual({ left: 240, top: 320 })
  })

  it('keeps show-on-no inside the viewport near the right and bottom edges', () => {
    expect(computeLayoutDialogShowPosition({
      scene: 'show-on-no',
      point: { x: 790, y: 790 },
      panel: rect(0, 0, 300, 100),
      no_action: rect(240, 70, 40, 20),
      viewport: { width: 800, height: 800 },
    })).toEqual({ left: 492, top: 692 })
  })

  it('falls back to center-bottom without a no action', () => {
    expect(computeLayoutDialogShowPosition({
      scene: 'show-on-no',
      point: { x: 500, y: 400 },
      panel: rect(0, 0, 300, 100),
      viewport: { width: 1200, height: 800 },
    })).toEqual({ left: 350, top: 292 })
  })
})
