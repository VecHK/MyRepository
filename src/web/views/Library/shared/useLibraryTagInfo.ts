import { useEffect, useState } from 'react'

import type { Tag, TagID } from '../../../../shared/tag'
import { requestAction } from 'web/api/action'
import { useChanges } from 'web/api/item-store'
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
  related_tag_names: ReadonlyMap<TagID, string>
}

let tag_info_promise: Promise<LibraryTagInfo | null> | null = null
let cached_tag_info: LibraryTagInfo | null = null

async function load_related_tag_names(): Promise<ReadonlyMap<TagID, string>> {
  const related_tag_names = new Map<TagID, string>()
  let offset = 0

  while (true) {
    const page = await requestAction('searchTagPage', {
      query: 'sys/related/',
      offset,
      limit: QUICK_TAG_SEARCH_PAGE_SIZE,
    })
    for (const tag of page.tags) {
      if (isRelatedTagName(tag.title)) {
        related_tag_names.set(tag.id, tag.title)
      }
    }
    if (!page.has_more || page.tags.length === 0) {
      break
    }
    offset += page.tags.length
  }

  return related_tag_names
}

function load_library_tag_info(): Promise<LibraryTagInfo | null> {
  if (tag_info_promise === null) {
    tag_info_promise = Promise.all([
      requestAction('searchTag', 'type/'),
      requestAction('searchTag', 'media/'),
      load_related_tag_names().catch(() => new Map<TagID, string>()),
    ])
      .then(([type_tags, media_tags, related_tag_names]) => {
        const allowed_names = new Set<string>(MEDIA_TYPE_TAG_NAMES)
        const info = {
          allowed_type_ids: new Set(
            type_tags
              .filter(tag => allowed_names.has(tag.title))
              .map(tag => tag.id),
          ),
          type_names: new Map(
            type_tags.map(tag => [tag.id, tag.title]),
          ),
          media_names: new Map(
            media_tags.map(tag => [tag.id, tag.title]),
          ),
          related_tag_ids: new Set(related_tag_names.keys()),
          related_tag_names,
        } satisfies LibraryTagInfo
        cached_tag_info = info
        return info
      })
      .catch(() => {
        tag_info_promise = null
        return null
      })
  }
  return tag_info_promise
}

let cachedVersion = -1
export function useLibraryTagInfo(): LibraryTagInfo | null {
  const [tag_info, setTagInfo] = useState<LibraryTagInfo | null>(cached_tag_info)
  const revision = useChanges('tags')

  useEffect(() => {
    if (cachedVersion !== revision) {
      cachedVersion = revision
      tag_info_promise = null
    }
    let active = true
    void load_library_tag_info().then(info => {
      if (active) {
        setTagInfo(info)
      }
    })
    return () => {
      active = false
    }
  }, [revision])

  return tag_info
}
