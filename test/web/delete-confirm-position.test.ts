import { computeDeleteConfirmPosition } from 'web/views/Library/shared/delete-confirm-position'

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

describe('delete confirmation popover position', () => {
  it('puts the click point at the center of the cancel button', () => {
    expect(computeDeleteConfirmPosition({
      point: { x: 500, y: 400 },
      panel: rect(0, 0, 300, 100),
      cancel: rect(240, 70, 40, 20),
      viewport: { width: 1200, height: 800 },
    })).toEqual({ left: 240, top: 320 })
  })

  it('keeps the panel inside the viewport near the right and bottom edges', () => {
    expect(computeDeleteConfirmPosition({
      point: { x: 790, y: 790 },
      panel: rect(0, 0, 300, 100),
      cancel: rect(240, 70, 40, 20),
      viewport: { width: 800, height: 800 },
    })).toEqual({ left: 492, top: 692 })
  })
})
