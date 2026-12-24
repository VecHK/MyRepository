import { useCallback, useEffect, useMemo, useState } from 'react'

import type { TagID } from '../../shared/tag'
import { requestAction } from 'web/api/action'
import {
  buildContentPolicyFilter,
  CONTENT_POLICY_TAG_NAME,
  loadContentPolicy,
  saveContentPolicy,
  type ContentPolicy,
} from 'web/content-policy'

export function useContentPolicy(controlled?: {
  policy: ContentPolicy
  on_change: (policy: ContentPolicy) => void
}) {
  const [local_policy, setLocalPolicy] = useState<ContentPolicy>(loadContentPolicy)
  const content_policy = controlled !== undefined ? controlled.policy : local_policy
  const controlled_on_change = controlled?.on_change
  const [nsfw_tag_id, setNsfwTagId] = useState<TagID | null>(null)

  useEffect(() => {
    if (content_policy === 'off' || nsfw_tag_id !== null) {
      return
    }
    let active = true
    requestAction('getTagIfNoexistsWillCreateIt', CONTENT_POLICY_TAG_NAME)
      .then(tag => {
        if (active) {
          setNsfwTagId(tag.id)
        }
      })
      .catch(error => {
        console.warn('加载内容策略标签失败', error)
      })
    return () => {
      active = false
    }
  }, [content_policy, nsfw_tag_id])

  const set_policy = useCallback((policy: ContentPolicy) => {
    if (controlled_on_change !== undefined) {
      controlled_on_change(policy)
      return
    }
    setLocalPolicy(policy)
    saveContentPolicy(policy)
  }, [controlled_on_change])

  const ready = content_policy === 'off' || nsfw_tag_id !== null
  const content_filter = useMemo(() => (
    ready ? buildContentPolicyFilter(content_policy, nsfw_tag_id) : null
  ), [content_policy, nsfw_tag_id, ready])

  return {
    content_policy,
    set_content_policy: set_policy,
    content_filter,
    content_policy_ready: ready,
  }
}
