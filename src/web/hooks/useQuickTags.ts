import { useEffect, useState } from 'react'

import type { Tag } from '../../shared/tag'
import { requestAction } from 'web/api/action'
import { useChanges } from '../api/item-store'

export function useQuickTags() {
  const revision = useChanges('tags')
  const [quick_tags, setQuickTags] = useState<Tag[]>([])
  const [quick_tags_loading, setQuickTagsLoading] = useState(true)

  useEffect(() => {
    let active = true
    requestAction('getQuickTags')
      .then(tags => {
        if (active) {
          setQuickTags(tags)
        }
      })
      .catch(error => {
        console.warn('加载快捷 tag 失败', error)
      })
      .finally(() => {
        if (active) {
          setQuickTagsLoading(false)
        }
      })
    return () => {
      active = false
    }
  }, [revision])

  return {
    quick_tags,
    setQuickTags,
    quick_tags_loading,
  }
}
