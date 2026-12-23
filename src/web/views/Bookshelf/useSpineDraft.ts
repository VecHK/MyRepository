import { useState } from 'react'
import type { Item } from '../../../shared/item'
import { getBookTexture, type SpineDesign, type SpineLayer } from './book-texture'
import { getSpineDesign } from './book-geometry'
import { defaultSpine } from './spine-layout'

type Snapshot = { design: SpineDesign; selected: number }
type History = {
  past: Snapshot[]
  current: Snapshot
  future: Snapshot[]
  group?: string
}

export function useSpineDraft(item: Item) {
  const [initial] = useState(() => getBookTexture(item))
  const [enabled, setEnabled] = useState(() => initial?.mode !== 'no-spine' || !!getSpineDesign(initial))
  const [history, setHistory] = useState<History>(() => {
    const design = getSpineDesign(initial) ?? defaultSpine(item.title)
    return { past: [], current: { design, selected: design.layers.length ? 0 : -1 }, future: [] }
  })
  const { design, selected } = history.current

  function select(index: number) {
    setHistory(prev => ({ ...prev, group: undefined, current: { ...prev.current, selected: index } }))
  }

  // Keep a single undo entry for a typing session or a continuous slider gesture.
  function change(design: SpineDesign, index = selected, group?: string) {
    setHistory(prev => ({
      past: group && group === prev.group ? prev.past : [...prev.past.slice(-49), prev.current],
      current: { design, selected: index },
      future: [], group,
    }))
  }

  function replace(index: number, layer: SpineLayer, group?: string) {
    const layers = design.layers.slice()
    layers[index] = layer
    change({ ...design, layers }, index, group)
  }

  function append(additions: SpineLayer[]) {
    const layers = [...design.layers, ...additions]
    change({ ...design, layers }, layers.length - 1)
  }

  function remove() {
    if (selected < 0) return
    const layers = design.layers.filter((_, index) => index !== selected)
    change({ ...design, layers }, Math.min(selected, layers.length - 1))
  }

  function reorder(delta: -1 | 1) {
    const layers = design.layers.slice()
    const next = selected + delta
    if (!layers[selected] || !layers[next]) return
    layers.splice(next, 0, ...layers.splice(selected, 1))
    change({ ...design, layers }, next)
  }

  function undo() {
    setHistory(({ past, current, future }) => ({
      past: past.slice(0, -1), current: past.at(-1) ?? current,
      future: past.length ? [current, ...future] : future,
    }))
  }

  function redo() {
    setHistory(({ past, current, future }) => ({
      past: future.length ? [...past, current] : past,
      current: future[0] ?? current, future: future.slice(1),
    }))
  }

  return {
    itemId: item.id,
    enabled, setEnabled, design, selected, select, change, replace, append, remove, reorder,
    canUndo: history.past.length > 0, canRedo: history.future.length > 0, undo, redo,
    reset: () => change(defaultSpine(item.title), 0),
    endGroup: () => setHistory(prev => prev.group ? { ...prev, group: undefined } : prev),
  }
}
