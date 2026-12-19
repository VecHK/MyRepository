import { useMemo } from 'react'

import type { Item } from 'server/core/Item'
import { fileId2Url } from 'web/api/action'
import type { PageDirection } from 'web/utils/page-direction'
import { DEFAULT_BOOK_SPINE_RATIO } from './book-geometry'
import {
  getBookFaces,
  isBookTextureV2,
  type BookTextureConfig,
  type TextureFileRef,
} from './book-texture'

export type BookFaces = {
  front: string | null
  spine: string | null
  back: string | null
  face_ratio: number
  spine_ratio: number
}

function fileUrl(file: TextureFileRef | null): string | null {
  return file === null ? null : fileId2Url(file.file_id)
}

export function useBookFaces(
  item: Item,
  config: BookTextureConfig | null,
  direction: PageDirection,
): {
  faces: BookFaces | null
  loading: boolean
  error: unknown
} {
  const faces = useMemo(() => {
    if (!isBookTextureV2(config)) {
      return null
    }
    const face_refs = getBookFaces(config, direction)
    if (face_refs.front === null) {
      return null
    }
    return {
      front: fileUrl(face_refs.front),
      spine: fileUrl(face_refs.spine),
      back: fileUrl(face_refs.back),
      face_ratio: face_refs.front.width / face_refs.front.height,
      spine_ratio: face_refs.spine === null
        ? DEFAULT_BOOK_SPINE_RATIO
        : face_refs.spine.width / face_refs.spine.height,
    } satisfies BookFaces
  }, [item.id, config, direction])

  return { faces, loading: false, error: null }
}
