import { useEffect, useState } from 'react'

import type { Tag, TagID } from 'server/core/Tag'
import { requestAction } from 'web/api/action'
import { isRelatedTagName } from '../../Bookshelf/book-texture-related'
import { QUICK_TAG_SEARCH_PAGE_SIZE } from '../../../../shared/quick-tags'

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
  related_tag_ids: ReadonlySet<TagID>
}

let tag_info_promise: Promise<LibraryTagInfo | null> | null = null

async function load_related_tag_ids(): Promise<ReadonlySet<TagID>> {
  const related_tag_ids = new Set<TagID>()
  let offset = 0

  while (true) {
    const page = await requestAction('searchTagPage', {
      query: 'sys/related/',
      offset,
      limit: QUICK_TAG_SEARCH_PAGE_SIZE,
    })
    for (const tag of page.tags) {
      if (isRelatedTagName(tag.name)) {
        related_tag_ids.add(tag.id)
      }
    }
    if (!page.has_more || page.tags.length === 0) {
      break
    }
    offset += page.tags.length
  }

  return related_tag_ids
}

function load_library_tag_info(): Promise<LibraryTagInfo | null> {
  if (tag_info_promise === null) {
    tag_info_promise = Promise.all([
      requestAction('searchTag', 'type/'),
      requestAction('searchTag', 'media/'),
      load_related_tag_ids().catch(() => new Set<TagID>()),
    ])
      .then(([type_tags, media_tags, related_tag_ids]) => {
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
          related_tag_ids,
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
