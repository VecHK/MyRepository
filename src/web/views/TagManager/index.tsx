import { useEffect, useState, type CSSProperties, type ReactNode, type UIEvent } from 'react'

import type { Tag, TagID } from 'server/core/Tag'
import { requestAction } from 'web/api/action'
import { useTagSearchPages } from 'web/hooks/useTagSearchPages'
import {
  getTagColor,
  QUICK_TAG_COLOR_HEX,
} from '../../../shared/quick-tags'
import TagInfoBar from './TagInfoBar'
import './index.scss'

export default function TagManagerView({
  selected_tag_id,
  quick_tags,
  quick_tags_loading,
  on_select_tag,
  on_quick_tags_change,
  on_tag_deleted,
  on_results_scroll_bottom,
  children,
}: {
  selected_tag_id: TagID | null
  quick_tags: Tag[]
  quick_tags_loading: boolean
  on_select_tag: (tag_id: TagID) => void
  on_quick_tags_change: (tags: Tag[]) => void
  on_tag_deleted: (tag_id: TagID) => void
  on_results_scroll_bottom: () => void
  children: ReactNode
}) {
  const search = useTagSearchPages()
  const [selected_tag, setSelectedTag] = useState<Tag | null>(null)
  const [selected_tag_loading, setSelectedTagLoading] = useState(false)
  const [selected_tag_error, setSelectedTagError] = useState<string | null>(null)

  useEffect(() => {
    if (selected_tag_id === null) {
      setSelectedTag(null)
      setSelectedTagLoading(false)
      setSelectedTagError(null)
      return
    }
    let active = true
    setSelectedTag(null)
    setSelectedTagLoading(true)
    setSelectedTagError(null)
    requestAction('getTag', { tag_id: selected_tag_id })
      .then(tag => {
        if (active) {
          setSelectedTag(tag)
        }
      })
      .catch(error => {
        console.error('加载 tag 失败', error)
        if (active) {
          setSelectedTagError('未找到这个 tag，或加载失败')
        }
      })
      .finally(() => {
        if (active) {
          setSelectedTagLoading(false)
        }
      })
    return () => {
      active = false
    }
  }, [selected_tag_id])

  const visible_selected_tag = (
    selected_tag !== null && selected_tag.id === selected_tag_id
  ) ? selected_tag : null

  function on_tag_changed(next_tag: Tag) {
    if (next_tag.id !== selected_tag_id) {
      return
    }
    setSelectedTag(next_tag)
    search.replace_tag(next_tag)
  }

  function on_tag_scroll(event: UIEvent<HTMLDivElement>) {
    const target = event.currentTarget
    if (target.scrollHeight - target.scrollTop - target.clientHeight < 160) {
      void search.load_more()
    }
  }

  return (
    <main className="tag-manager-view">
      <aside className="tag-manager-list">
        <div className="tag-manager-search">
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          >
            <circle cx="11" cy="11" r="6.5" />
            <path d="m16 16 4 4" />
          </svg>
          <input
            type="search"
            aria-label="搜索 tag"
            placeholder="搜索 tag…"
            value={search.query}
            onChange={event => search.setQuery(event.target.value)}
          />
        </div>

        {search.error !== null && (
          <div className="tag-manager-search-error" role="alert">
            <span>{search.error}</span>
            <button type="button" onClick={search.retry}>重试</button>
          </div>
        )}

        <div className="tag-manager-tag-list" onScroll={on_tag_scroll}>
          {search.loading
            ? <div className="tag-manager-list-message">加载中…</div>
            : search.tags.length === 0
              ? <div className="tag-manager-list-message">没有找到 tag</div>
              : search.tags.map(tag => {
                  const color = getTagColor(tag.attributes)
                  const active = selected_tag_id === tag.id
                  return (
                    <button
                      type="button"
                      key={tag.id}
                      className={`tag-manager-tag-row ${active ? 'active' : ''}`}
                      aria-pressed={active}
                      onClick={() => {
                        if (!active) {
                          on_select_tag(tag.id)
                        }
                      }}
                    >
                      <span
                        className={`tag-manager-color-dot ${color === null ? 'is-colorless' : ''}`}
                        style={color === null ? undefined : {
                          '--tag-color': QUICK_TAG_COLOR_HEX[color],
                        } as CSSProperties}
                      />
                      <span className="tag-manager-tag-name">{tag.name}</span>
                    </button>
                  )
                })}
          {!search.loading && search.tags.length > 0 && (
            search.has_more || search.loading_more
              ? (
                <button
                  type="button"
                  className="tag-manager-load-more"
                  disabled={search.loading_more}
                  onClick={() => { void search.load_more() }}
                >{search.loading_more ? '加载中…' : '加载更多'}</button>
              )
              : <div className="tag-manager-list-end">已加载全部 tag</div>
          )}
        </div>
      </aside>

      <section className="tag-manager-detail">
        {selected_tag_id === null
          ? <div className="tag-manager-detail-empty">从左侧选择一个 tag</div>
          : selected_tag_error !== null
            ? <div className="tag-manager-detail-empty is-error">{selected_tag_error}</div>
            : selected_tag_loading || visible_selected_tag === null
              ? <div className="tag-manager-detail-empty">加载中…</div>
              : (
                <>
                  <TagInfoBar
                    key={visible_selected_tag.id}
                    tag={visible_selected_tag}
                    quick_tags={quick_tags}
                    quick_tags_loading={quick_tags_loading}
                    on_tag_changed={on_tag_changed}
                    on_quick_tags_change={on_quick_tags_change}
                    on_tag_deleted={on_tag_deleted}
                  />
                  <div
                    className="tag-manager-results"
                    onScroll={event => {
                      const target = event.currentTarget
                      if (target.scrollHeight - target.scrollTop - target.clientHeight < 320) {
                        on_results_scroll_bottom()
                      }
                    }}
                  >{children}</div>
                </>
              )
        }
      </section>
    </main>
  )
}
