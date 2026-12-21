import type { Item } from '../../../shared/item'

export function SyntheticSpine({ title }: { title: string }) {
  return (
    <div className="book-synthetic-spine">
      <span>{title}</span>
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
