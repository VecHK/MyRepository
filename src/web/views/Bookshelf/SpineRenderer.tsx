import { useId, type ReactNode } from 'react'
import { blobUrl } from 'web/api/action'
import type { ItemID } from '../../../shared/item'
import type { SpineDesign, SpineImageLayer, SpineLayer } from './book-texture'
import { BOOK_REFERENCE_HEIGHT } from './book-geometry'
import {
  DEFAULT_MARK_COLOR, layerBox, SPINE_CONTENT_BOTTOM, SPINE_FONT, SPINE_HEADER,
  spineContentBounds, type SpineContentBounds,
} from './spine-layout'
import { rotatedCropBounds } from './spine-crop'

function RepositoryMark({
  thickness,
  color,
  itemId,
  showLogo,
  showItemId,
}: {
  thickness: number
  color: string
  itemId: ItemID
  showLogo: boolean
  showItemId: boolean
}) {
  const size = Math.min(thickness * 0.8, 34)
  const center = thickness / 2
  const textWidth = thickness * 0.82
  const numberSize = Math.min(13, textWidth / (String(itemId).length * 0.7))
  return (
    <g fill={color} pointerEvents="none">
      {showLogo && (
        <svg x={(thickness - size) / 2} y={(SPINE_HEADER - size) / 2} width={size} height={size} viewBox="0 0 40 40">
          <title>MyRepository</title>
          {/* The letter contours punch through the book to the spine colour. */}
          <path fillRule="evenodd" d="M3 7Q12 4 19 9V33Q12 28 3 30Z M6 25V13H8L11 18L14 13H16V25H14V17L11 22L8 17V25Z" />
          <path fillRule="evenodd" d="M21 9Q29 4 37 7V30Q28 28 21 33Z M24 25V13H30A4 4 0 0 1 31 21L34 25H31L28 21H26V25Z M26 15V19H30A2 2 0 0 0 30 15Z" />
        </svg>
      )}
      {showItemId && (
        <g textAnchor="middle" dominantBaseline="central">
          <text x={center} y={SPINE_CONTENT_BOTTOM + 10} fontSize={Math.min(9, textWidth / 3.3)} fontWeight={500}>ItemID</text>
          <text x={center} y={SPINE_CONTENT_BOTTOM + 23} fontSize={numberSize} fontWeight={700}
            style={{ fontVariantNumeric: 'tabular-nums' }}>{itemId}</text>
        </g>
      )}
    </g>
  )
}

export function spineImageUrl(fileId: string) {
  return fileId.startsWith('blob:') ? fileId : blobUrl(fileId)
}

type ImageBounds = { x: number; y: number; width: number; height: number }

export function SpineArtwork({ layer, bounds }: { layer: SpineImageLayer; bounds: ImageBounds }) {
  const clipId = useId()
  const { x, y, width, height } = bounds
  const { crop, file_id } = layer.source
  const circle = layer.clip_shape === 'circle'
  const rotation = layer.rotation ?? 0
  const view = rotatedCropBounds(crop, rotation)
  const centerX = crop.x + crop.width / 2
  const centerY = crop.y + crop.height / 2
  return (
    <g clipPath={circle ? `url(#${clipId})` : undefined}>
      {circle && (
        <defs>
          <clipPath id={clipId}>
            <circle cx={x + width / 2} cy={y + height / 2} r={Math.min(width, height) / 2} />
          </clipPath>
        </defs>
      )}
      <svg x={x} y={y} width={width} height={height} overflow="hidden"
        viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`} preserveAspectRatio="none">
        <image
          href={spineImageUrl(file_id)}
          width={1}
          height={1}
          preserveAspectRatio="none"
          transform={rotation === 0 ? undefined : `rotate(${rotation} ${centerX} ${centerY})`}
        />
      </svg>
    </g>
  )
}

function Layer({
  layer,
  thickness,
  index,
  bounds,
}: {
  layer: SpineLayer
  thickness: number
  index: number
  bounds: SpineContentBounds
}) {
  const box = layerBox(layer, thickness, bounds)
  const { x, y, cx, cy, width, height, scale } = box
  return (
    <g data-layer={index}>
      {layer.kind === 'text' ? (
        <text
          x={cx} y={cy} textAnchor="middle" dominantBaseline="central"
          fill={layer.color} fontSize={layer.size * scale} fontWeight={layer.bold ? 700 : 400}
          textLength={layer.vertical ? height : width} lengthAdjust="spacingAndGlyphs"
          style={{ writingMode: layer.vertical ? 'vertical-rl' : 'horizontal-tb', textOrientation: 'mixed', whiteSpace: 'pre' }}
        >{layer.text}</text>
      ) : (
        <SpineArtwork layer={layer} bounds={box} />
      )}
      <rect x={x} y={y} width={width} height={height} fill="transparent" />
    </g>
  )
}

export default function SpineRenderer({ design, itemId, children }: {
  design: SpineDesign
  itemId: ItemID
  children?: ReactNode
}) {
  const bounds = spineContentBounds(design)
  const showLogo = design.hide_mr_logo !== true
  const showItemId = design.hide_item_id !== true
  return (
    <svg
      className="book-designed-spine" width="100%" height="100%"
      viewBox={`0 0 ${design.thickness} ${BOOK_REFERENCE_HEIGHT}`} preserveAspectRatio="none"
      style={{ display: 'block', fontFamily: SPINE_FONT, userSelect: 'none' }}
    >
      <rect width={design.thickness} height={BOOK_REFERENCE_HEIGHT} fill={design.background} />
      {design.layers.map((layer, index) => (
        <Layer key={index} layer={layer} index={index} thickness={design.thickness} bounds={bounds} />
      ))}
      {(showLogo || showItemId) && (
        <RepositoryMark
          thickness={design.thickness}
          color={design.mark_color ?? DEFAULT_MARK_COLOR}
          itemId={itemId}
          showLogo={showLogo}
          showItemId={showItemId}
        />
      )}
      {children}
    </svg>
  )
}
