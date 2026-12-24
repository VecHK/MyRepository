import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import {
  PAGE_TURN_DURATION_MS, recordDragSample, getDragProgress, getRelease,
  type DragSample, type PageTurnTransition,
} from './page-turn'
import { planPageTurn } from './page-turn-layout'
import { getPageTurnDelta, type ReaderDirection, type ReaderSpread } from './reader-layout'
import type { ViewerImage } from './types'
import { getPointerZone, getSwipePageDelta } from './ui-controls'

type Options = {
  enabled: boolean
  animated: boolean
  direction: ReaderDirection
  spreads: ReaderSpread[]
  index: number
  images: ViewerImage[]
  commit: (page: ViewerImage) => void
  toggleUi: () => void
}

type Gesture = {
  id: number
  element: HTMLDivElement
  x: number
  y: number
  sign: number
  samples: DragSample[]
}

type Turn = PageTurnTransition & {
  started: number | null
  queued?: -1 | 1
  duration: number
  initial: number
}

function release(gesture: Gesture | null) {
  if (gesture?.element.hasPointerCapture(gesture.id)) {
    gesture.element.releasePointerCapture(gesture.id)
  }
}

export function usePageTurn({
  enabled, animated, direction, spreads, index, images, commit, toggleUi,
}: Options) {
  const [visible, setVisible] = useState<PageTurnTransition | null>(null)
  const [nextKey, setNextKey] = useState<-1 | 1 | null>(null)
  const active = useRef<Turn | null>(null)
  const pointer = useRef<Gesture | null>(null)
  const frame = useRef<number | null>(null)
  const deadline = useRef<number | null>(null)
  const width = spreads[index]?.pages[0]?.width || window.innerWidth

  const reset = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    if (deadline.current !== null) window.clearTimeout(deadline.current)
    deadline.current = null
    frame.current = null
    active.current = null
    const gesture = pointer.current
    pointer.current = null
    release(gesture)
    setVisible(null)
  }, [])

  useLayoutEffect(() => {
    window.addEventListener('blur', reset)
    return () => {
      window.removeEventListener('blur', reset)
      reset()
    }
  }, [enabled, animated, direction, spreads, index, reset])

  function complete(turn: Turn) {
    if (active.current !== turn) return
    reset()
    if (turn.phase === 'settling') commit(images[turn.to.start])
    if (turn.queued) setNextKey(turn.queued)
  }

  function schedule() {
    const turn = active.current
    if (turn && turn.phase !== 'dragging' && deadline.current === null) {
      // A suspended frame loop must never leave the keyboard locked.
      deadline.current = window.setTimeout(() => complete(turn), turn.duration + 500)
    }
    if (frame.current === null) frame.current = requestAnimationFrame(tick)
  }

  function tick(now: number) {
    frame.current = null
    const turn = active.current
    if (!turn) return
    if (turn.phase === 'dragging') {
      turn.draw?.(turn.progress)
      return
    }
    // Start the clock after mounting the leaf and uploading its textures.
    if (!turn.draw) {
      schedule()
      return
    }
    turn.started ??= now
    const finish = turn.phase === 'settling'
    const t = Math.min(1, Math.max(0, (now - turn.started) / turn.duration))
    const eased = turn.duration === PAGE_TURN_DURATION_MS
      ? t * t * (3 - 2 * t)
      : 1 - (1 - t) ** 3
    turn.progress = turn.initial + ((finish ? 1 : 0) - turn.initial) * eased
    turn.draw?.(turn.progress)
    if (t < 1) {
      schedule()
      return
    }
    complete(turn)
  }

  function begin(delta: -1 | 1, dragging: boolean) {
    const from = spreads[index]
    const to = spreads[index + delta]
    if (!enabled || !from || !to || active.current) return
    const plan = animated && planPageTurn(from, to, direction, delta, window.innerWidth, window.innerHeight)
    if (!plan || plan.kind === 'none') {
      if (!dragging) commit(images[to.start])
      return
    }
    active.current = {
      plan, to, phase: dragging ? 'dragging' : 'settling',
      progress: 0, initial: 0, duration: PAGE_TURN_DURATION_MS,
      started: null,
    }
    setVisible(active.current)
    schedule()
  }

  function turnPage(delta: -1 | 1, repeat = false) {
    if (pointer.current) reset()
    if (active.current) {
      if (!repeat) active.current.queued = delta
      return
    }
    begin(delta, false)
  }

  // The committed spread index is available only on the next render.
  useLayoutEffect(() => {
    if (nextKey === null) return
    setNextKey(null)
    turnPage(nextKey)
  }, [nextKey, turnPage])

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (pointer.current) {
      reset()
      return
    }
    if (!enabled || active.current || !event.isPrimary || event.button !== 0) return
    pointer.current = {
      id: event.pointerId, element: event.currentTarget,
      x: event.clientX, y: event.clientY, sign: 0,
      samples: [{ x: 0, time: event.timeStamp }],
    }
    if (event.isTrusted) event.currentTarget.setPointerCapture(event.pointerId)
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const gesture = pointer.current
    if (!gesture || event.pointerId !== gesture.id) return
    const dx = event.clientX - gesture.x
    const dy = event.clientY - gesture.y
    if (!gesture.sign) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return
      if (Math.abs(dx) <= Math.abs(dy)) return reset()
      gesture.sign = Math.sign(dx)
      const delta = getPageTurnDelta(direction, dx > 0 ? 'left' : 'right')
      if (delta) begin(delta, true)
    }
    const distance = dx * gesture.sign
    recordDragSample(gesture.samples, { x: distance, time: event.timeStamp })
    if (active.current) {
      active.current.progress = getDragProgress(distance, width, active.current.plan.kind === 'two-page')
      schedule()
    }
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    onPointerMove(event)
    const gesture = pointer.current
    if (!gesture || event.pointerId !== gesture.id) return
    pointer.current = null
    release(gesture)
    const dx = event.clientX - gesture.x
    const dy = event.clientY - gesture.y
    if (!gesture.sign) {
      const touch = event.pointerType === 'touch'
      if (Math.hypot(dx, dy) > (touch ? 10 : 5)) return
      const zone = getPointerZone(event.clientX, window.innerWidth)
      if (touch && zone === 'center') toggleUi()
      const delta = getPageTurnDelta(direction, zone)
      if (delta) turnPage(delta)
      return
    }
    const turn = active.current
    if (!turn) {
      const delta = getSwipePageDelta(direction, dx, dy)
      if (delta && dx * gesture.sign > 0) turnPage(delta)
      return
    }
    const { finish, duration } = getRelease(dx * gesture.sign, width, turn.progress, gesture.samples)
    if (!finish && !turn.draw) return reset()
    turn.phase = finish ? 'settling' : 'returning'
    turn.initial = turn.progress
    turn.started = null
    turn.duration = duration
    schedule()
  }

  function cancelPointer(event: PointerEvent<HTMLDivElement>) {
    if (pointer.current?.id === event.pointerId) reset()
  }

  return {
    visible, active, pointer, turnPage,
    controls: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: cancelPointer, onLostPointerCapture: cancelPointer },
  }
}
