import { useCallback, useEffect, useRef, useState } from 'react'

import type { Tag, TagID } from '../../shared/tag'
import { requestAction } from 'web/api/action'
import { useChanges } from '../api/item-store'
import { QUICK_TAG_SEARCH_PAGE_SIZE } from '../../shared/quick-tags'

const TAG_SEARCH_DEBOUNCE_MS = 250

export function useTagSearchPages() {
  const tagsRevision = useChanges('tags')
  const [query, setQuery] = useState('')
  const [debounced_query, setDebouncedQuery] = useState('')
  const [tags, setTags] = useState<Tag[]>([])
  const [has_more, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loading_more, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reload_key, setReloadKey] = useState(0)
  const request_seq_ref = useRef(0)
  const loading_more_ref = useRef(false)
  const removed_tag_ids_ref = useRef(new Set<TagID>())

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query)
    }, TAG_SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [query])

  useEffect(() => {
    const seq = ++request_seq_ref.current
    loading_more_ref.current = false
    removed_tag_ids_ref.current = new Set()
    setTags([])
    setHasMore(false)
    setLoadingMore(false)
    setLoading(true)
    setError(null)
    requestAction('searchTagPage', {
      query: debounced_query,
      offset: 0,
      limit: QUICK_TAG_SEARCH_PAGE_SIZE,
    }).then(page => {
      if (seq !== request_seq_ref.current) {
        return
      }
      setTags(page.tags.filter(tag => !removed_tag_ids_ref.current.has(tag.id)))
      setHasMore(page.has_more)
    }).catch(load_error => {
      console.error('加载 tag 列表失败', load_error)
      if (seq === request_seq_ref.current) {
        setError('加载 tag 列表失败')
      }
    }).finally(() => {
      if (seq === request_seq_ref.current) {
        setLoading(false)
      }
    })
  }, [debounced_query, reload_key, tagsRevision])

  const load_more = useCallback(async () => {
    if (loading || !has_more || loading_more_ref.current) {
      return
    }
    const seq = request_seq_ref.current
    loading_more_ref.current = true
    setLoadingMore(true)
    setError(null)
    try {
      const page = await requestAction('searchTagPage', {
        query: debounced_query,
        offset: tags.length,
        limit: QUICK_TAG_SEARCH_PAGE_SIZE,
      })
      if (seq !== request_seq_ref.current) {
        return
      }
      setTags(prev => {
        const seen = new Set(prev.map(tag => tag.id))
        return [
          ...prev,
          ...page.tags.filter(tag => (
            !seen.has(tag.id) &&
            !removed_tag_ids_ref.current.has(tag.id)
          )),
        ]
      })
      setHasMore(page.has_more)
    } catch (load_error) {
      console.error('加载更多 tag 失败', load_error)
      if (seq === request_seq_ref.current) {
        setError('加载更多 tag 失败')
      }
    } finally {
      loading_more_ref.current = false
      if (seq === request_seq_ref.current) {
        setLoadingMore(false)
      }
    }
  }, [debounced_query, has_more, loading, tags.length])

  const replace_tag = useCallback((next_tag: Tag) => {
    setTags(prev => prev.map(tag => tag.id === next_tag.id ? next_tag : tag))
  }, [])

  const remove_tag = useCallback((tag_id: TagID) => {
    removed_tag_ids_ref.current.add(tag_id)
    setTags(prev => prev.filter(tag => tag.id !== tag_id))
  }, [])

  const retry = useCallback(() => {
    setReloadKey(key => key + 1)
  }, [])

  return {
    query,
    setQuery,
    tags,
    has_more,
    loading,
    loading_more,
    error,
    load_more,
    replace_tag,
    remove_tag,
    retry,
  }
}
