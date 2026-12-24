import type { Item } from '../../../shared/item'
import type { BookTextureConfig } from './book-texture'
import { getSpineDesign } from './book-geometry'
import SpineRenderer from './SpineRenderer'

export function SyntheticSpine({ item, config }: { item: Item; config: BookTextureConfig | null }) {
  const design = getSpineDesign(config)
  if (design) return <SpineRenderer design={design} itemId={item.id} />
  return (
    <div className="book-synthetic-spine">
      <span>{item.title}</span>
    </div>
  )
}

export function MissingTextureSpine({ title }: { title: string }) {
  return (
    <div className="book-missing-spine">
      <span>（未设置贴图）{title}</span>
    </div>
  )
}

export function MissingTextureFront({ title }: { title: string }) {
  return (
    <div className="book-missing-front">
      <span>（未设置贴图）</span>
      <strong>{title}</strong>
    </div>
  )
}

export function FallbackFront({ item }: { item: Item }) {
  return (
    <div className="book-fallback-front">
      <span>{item.title}</span>
    </div>
  )
}

export function FallbackBack() {
  return <div className="book-fallback-back" />
}
