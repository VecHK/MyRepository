import {
  useEffect, useId, useMemo, useRef, useState, type KeyboardEvent,
} from 'react'

import type { FilterGroup } from '../../../shared/filter'
import { item_tag_ids, type Item } from '../../../shared/item'
import { requestAction } from 'web/api/action'
import type { SpineDesign } from './book-texture'
import {
  load_custom_spine_candidates,
  load_related_spine_candidates,
  merge_spine_library,
  related_tag_ids_in_order,
  type SpineLibraryCandidate,
  type SpineLibraryListingPayload,
} from './spine-library'
import SpineRenderer from './SpineRenderer'
import './SpineLibraryDialog.scss'

const SEARCH_DEBOUNCE_MS = 250

function list_spine_items(payload: SpineLibraryListingPayload) {
  return requestAction('listingItemAdvanced', payload)
}

function SpineLibraryRow({ candidate, onPick }: {
  candidate: SpineLibraryCandidate
  onPick: (design: SpineDesign) => void
}) {
  const button_ref = useRef<HTMLButtonElement>(null)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (visible) return
    if (typeof IntersectionObserver !== 'function') {
      setVisible(true)
      return
    }
    const element = button_ref.current
    if (element === null) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setVisible(true)
        observer.disconnect()
      }
    }, { rootMargin: '240px 0px' })
    observer.observe(element)
    return () => observer.disconnect()
  }, [visible])

  const title = candidate.title.trim() || '未命名书脊'
  return (
    <button
      ref={button_ref}
      type="button"
      className="spine-library-row"
      data-spine-id={candidate.id}
      aria-label={`使用《${title}》的自定义书脊`}
      onClick={() => onPick(candidate.design)}
    >
      <span
        className="spine-library-preview"
        aria-hidden="true"
        style={{ aspectRatio: `480 / ${candidate.design.thickness}` }}
      >
        {visible && (
          <span
            className="spine-library-spine"
            style={{ aspectRatio: `${candidate.design.thickness} / 480` }}
          >
            <SpineRenderer design={candidate.design} itemId={candidate.id} />
          </span>
        )}
      </span>
      <span className="spine-library-meta">
        <strong>{title}</strong>
        <small>自定义书脊</small>
      </span>
    </button>
  )
}

export default function SpineLibraryDialog({
  item,
  content_filter,
  onClose,
  onPick,
}: {
  item: Item
  content_filter: FilterGroup | null
  onClose: () => void
  onPick: (design: SpineDesign) => void
}) {
  const title_id = useId()
  const search_id = useId()
  const search_ref = useRef<HTMLInputElement>(null)
  const [search, setSearch] = useState('')
  const [applied_search, setAppliedSearch] = useState('')
  const [related, setRelated] = useState<SpineLibraryCandidate[]>([])
  const [related_loading, setRelatedLoading] = useState(true)
  const [related_error, setRelatedError] = useState<string | null>(null)
  const [custom, setCustom] = useState<SpineLibraryCandidate[]>([])
  const [custom_loading, setCustomLoading] = useState(true)
  const [custom_error, setCustomError] = useState<string | null>(null)

  useEffect(() => {
    search_ref.current?.focus()
  }, [])

  useEffect(() => {
    const next = search.trim()
    if (next === applied_search) return
    const timer = window.setTimeout(() => setAppliedSearch(next), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [search, applied_search])

  useEffect(() => {
    let active = true
    setRelatedLoading(true)
    setRelatedError(null)
    setRelated([])

    void (async () => {
      try {
        const tag_ids = [...new Set(item_tag_ids(item))]
        let candidates: SpineLibraryCandidate[] = []
        if (tag_ids.length > 0) {
          const tags = await Promise.all(
            tag_ids.map(tag_id => requestAction('getTag', { tag_id })),
          )
          const related_tag_ids = related_tag_ids_in_order(tag_ids, tags)
          if (related_tag_ids.length > 0) {
            candidates = await load_related_spine_candidates(
              list_spine_items,
              item.id,
              related_tag_ids,
              content_filter,
            )
          }
        }
        if (active) setRelated(candidates)
      } catch {
        if (active) setRelatedError('读取关联书脊失败，请稍后重试')
      } finally {
        if (active) setRelatedLoading(false)
      }
    })()

    return () => { active = false }
  }, [item, content_filter])

  useEffect(() => {
    let active = true
    setCustomLoading(true)
    setCustomError(null)
    setCustom([])

    void load_custom_spine_candidates(
      list_spine_items,
      item.id,
      applied_search,
      content_filter,
    ).then(candidates => {
      if (active) setCustom(candidates)
    }).catch(() => {
      if (active) setCustomError('读取书脊失败，请稍后重试')
    }).finally(() => {
      if (active) setCustomLoading(false)
    })

    return () => { active = false }
  }, [item.id, applied_search, content_filter])

  const sections = useMemo(
    () => merge_spine_library(related, custom),
    [related, custom],
  )

  function keyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    onClose()
  }

  return (
    <div className="spine-library-backdrop" role="presentation" onClick={onClose}>
      <section
        className="spine-library"
        role="dialog"
        aria-modal="true"
        aria-labelledby={title_id}
        onClick={event => event.stopPropagation()}
        onKeyDown={keyDown}
      >
        <header className="spine-library-head">
          <div>
            <h2 id={title_id}>复制书脊</h2>
            <p>选择其他书的自定义书脊，替换当前设计并继续编辑。</p>
          </div>
          <button
            type="button"
            className="spine-library-close"
            onClick={onClose}
            aria-label="关闭复制书脊窗口"
          >×</button>
        </header>
        <div className="spine-library-search">
          <label htmlFor={search_id}>搜索书名</label>
          <input
            ref={search_ref}
            id={search_id}
            type="search"
            value={search}
            placeholder="输入书名关键词"
            autoComplete="off"
            onChange={event => setSearch(event.target.value)}
          />
        </div>
        <div
          className="spine-library-body"
          aria-busy={related_loading || custom_loading}
        >
          {related_loading && (
            <div className="spine-library-status" role="status">正在读取关联书脊…</div>
          )}
          {related_error !== null && (
            <div className="spine-library-error" role="alert">{related_error}</div>
          )}
          {sections.related.length > 0 && (
            <section className="spine-library-group">
              <h3>关联书脊</h3>
              <div className="spine-library-rows">
                {sections.related.map(candidate => (
                  <SpineLibraryRow key={candidate.id} candidate={candidate} onPick={onPick} />
                ))}
              </div>
            </section>
          )}
          <section className="spine-library-group">
            <h3>其他书脊</h3>
            {custom_loading
              ? <div className="spine-library-status" role="status">正在读取书脊…</div>
              : custom_error !== null
                ? <div className="spine-library-error" role="alert">{custom_error}</div>
                : sections.other.length === 0
                  ? (
                    <div className="spine-library-empty">
                      {applied_search.length > 0
                        ? `没有找到书名包含「${applied_search}」的其他书脊`
                        : '暂无可复制的其他自定义书脊'}
                    </div>
                    )
                  : (
                    <div className="spine-library-rows">
                      {sections.other.map(candidate => (
                        <SpineLibraryRow key={candidate.id} candidate={candidate} onPick={onPick} />
                      ))}
                    </div>
                    )}
          </section>
        </div>
      </section>
    </div>
  )
}
