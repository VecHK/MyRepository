import { useEffect, useState } from 'react'

import type { Tag, TagID } from 'server/core/Tag'
import { requestAction } from 'web/api/action'

export const MEDIA_TYPE_TAG_NAMES = [
  'type/artistcg',
  'type/doujinshi',
  'type/manga',
  'type/cg',
  'type/imageset',
] as const

export type LibraryTagInfo = {
  allowed_type_ids: ReadonlySet<TagID>
  type_names: ReadonlyMap<TagID, string>
  media_names: ReadonlyMap<TagID, string>
}

let tag_info_promise: Promise<LibraryTagInfo | null> | null = null

function load_library_tag_info(): Promise<LibraryTagInfo | null> {
  if (tag_info_promise === null) {
    tag_info_promise = Promise.all([
      requestAction('searchTag', 'type/'),
      requestAction('searchTag', 'media/'),
    ])
      .then(([type_tags, media_tags]) => {
        const allowed_names = new Set<string>(MEDIA_TYPE_TAG_NAMES)
        return {
          allowed_type_ids: new Set(
            type_tags
              .filter(tag => allowed_names.has(tag.name))
              .map(tag => tag.id),
          ),
          type_names: new Map(
            type_tags.map(tag => [tag.id, tag.name]),
          ),
          media_names: new Map(
            media_tags.map(tag => [tag.id, tag.name]),
          ),
        } satisfies LibraryTagInfo
      })
      .catch(() => {
        tag_info_promise = null
        return null
      })
  }
  return tag_info_promise
}

export function useLibraryTagInfo(): LibraryTagInfo | null {
  const [tag_info, setTagInfo] = useState<LibraryTagInfo | null>(null)

  useEffect(() => {
    let active = true
    void load_library_tag_info().then(info => {
      if (active) {
        setTagInfo(info)
      }
    })
    return () => {
      active = false
    }
  }, [])

  return tag_info
}
