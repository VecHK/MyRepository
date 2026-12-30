import { describe, expect, it } from 'vitest'
import {
  buildMarqueeBox,
  collectIntersectingIds,
  computeAutoScrollStep,
  computeGridLayoutItemBoxes,
  mergeMarqueeSelection,
  resolveMarqueeSelectionMode,
  sameIdList,
} from 'web/utils/marquee-selection'

describe('marquee-selection geometry and merging', () => {
  it('normalizes marquee box coordinates across all drag directions', () => {
    expect(buildMarqueeBox({ x: 320, y: 480 }, { x: 100, y: 120 })).toEqual({
      left: 100,
      top: 120,
      right: 320,
      bottom: 480,
      width: 220,
      height: 360,
    })
    expect(buildMarqueeBox({ x: 40, y: 300 }, { x: 240, y: 80 })).toEqual({
      left: 40,
      top: 80,
      right: 240,
      bottom: 300,
      width: 200,
      height: 220,
    })
  })

  it('collects whiteboard/grid items intersecting the marquee box', () => {
    const boxes = [
      { id: 1, left: 24, top: 24, right: 212, bottom: 204 },
      { id: 2, left: 256, top: 24, right: 444, bottom: 204 },
      { id: 3, left: 488, top: 24, right: 676, bottom: 204 },
      { id: 4, left: 24, top: 240, right: 212, bottom: 420 },
    ]
    const marquee = buildMarqueeBox({ x: 180, y: 180 }, { x: 300, y: 100 })
    expect(collectIntersectingIds(marquee, boxes)).toEqual([1, 2])
  })

  it('resolves modifier modes and merges selection via replace, add, and toggle', () => {
    expect(resolveMarqueeSelectionMode({
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
    })).toBe('replace')
    expect(resolveMarqueeSelectionMode({
      metaKey: false,
      ctrlKey: false,
      shiftKey: true,
    })).toBe('add')
    expect(resolveMarqueeSelectionMode({
      metaKey: true,
      ctrlKey: false,
      shiftKey: true,
    })).toBe('toggle')

    expect(mergeMarqueeSelection({
      initial_ids: [10, 20],
      hit_ids: [20, 30],
      mode: 'replace',
    })).toEqual([20, 30])

    expect(mergeMarqueeSelection({
      initial_ids: [10, 20],
      hit_ids: [20, 30, 40],
      mode: 'add',
    })).toEqual([10, 20, 30, 40])

    expect(mergeMarqueeSelection({
      initial_ids: [10, 20, 30],
      hit_ids: [20, 40],
      mode: 'toggle',
    })).toEqual([10, 30, 40])
  })

  it('computes virtualized grid item boxes including leading empty slots, unmounted rows, and DOM overrides', () => {
    // 3 columns, width 524, gap_x 22 => cell_width = (524 - 44) / 3 = 160
    const boxes = computeGridLayoutItemBoxes({
      rows: [
        {
          items: [{ id: 1 }, { id: 2 }],
          leading_empty: 1,
          height: 250,
          item_sizes: [
            { width: 160, height: 250 },
            { width: 160, height: 250 },
          ],
        },
        {
          // Off-screen unmeasured placeholder row
          items: [{ id: 3 }, { id: 4 }, { id: 5 }],
          leading_empty: 0,
          height: 280,
        },
      ],
      columns: 3,
      grid_width: 524,
      gap_x: 22,
      gap_y: 30,
      dom_overrides: new Map([
        [2, { left: 363.5, top: 0.5, right: 523.5, bottom: 250.5 }],
      ]),
    })

    expect(boxes).toEqual([
      { id: 1, left: 182, top: 0, right: 342, bottom: 250 },
      { id: 2, left: 363.5, top: 0.5, right: 523.5, bottom: 250.5 },
      { id: 3, left: 0, top: 280, right: 160, bottom: 560 },
      { id: 4, left: 182, top: 280, right: 342, bottom: 560 },
      { id: 5, left: 364, top: 280, right: 524, bottom: 560 },
    ])

    // Marquee spanning from row 0 col 1 down into row 1 col 1 selects [1, 4]
    const marquee = buildMarqueeBox({ x: 200, y: 120 }, { x: 300, y: 350 })
    expect(collectIntersectingIds(marquee, boxes)).toEqual([1, 4])
  })

  it('computes proportional auto-scroll steps near container edges and 0 in middle', () => {
    expect(computeAutoScrollStep(300, 56, 800)).toBe(0)
    expect(computeAutoScrollStep(56, 56, 800, 48, 18)).toBe(-18)
    expect(computeAutoScrollStep(80, 56, 800, 48, 18)).toBe(-9)
    expect(computeAutoScrollStep(800, 56, 800, 48, 18)).toBe(18)
    expect(computeAutoScrollStep(820, 56, 800, 48, 18)).toBe(18)
  })

  it('compares ordered ID lists accurately via sameIdList', () => {
    expect(sameIdList([1, 2, 3], [1, 2, 3])).toBe(true)
    expect(sameIdList([1, 2], [2, 1])).toBe(false)
    expect(sameIdList([1, 2], [1, 2, 3])).toBe(false)
  })
})
