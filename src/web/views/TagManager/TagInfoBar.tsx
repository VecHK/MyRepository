import { useEffect, useRef, useState, type CSSProperties } from 'react'

import type { Tag } from '../../../shared/tag'
import { requestAction } from 'web/api/action'
import { appConfirm } from 'web/components/WindowDialog'
import Button from '../../components/Button'
import {
  getQuickTagOrder,
  getTagColor,
  QUICK_TAG_COLOR_HEX,
  QUICK_TAG_COLOR_LABELS,
  QUICK_TAG_COLORS,
  sortQuickTags,
  withTagColor,
  type QuickTagColor,
} from '../../../shared/quick-tags'

export default function TagInfoBar({
  tag,
  quick_tags,
  on_tag_changed,
  on_quick_tags_change,
  on_tag_deleted,
}: {
  tag: Tag
  quick_tags: Tag[]
  on_tag_changed: (tag: Tag) => void
  on_quick_tags_change: (tags: Tag[]) => void
  on_tag_deleted: (tag_id: Tag['id']) => void
}) {
  const [name_draft, setNameDraft] = useState(tag.title)
  const [saving, setSaving] = useState<'name' | 'color' | 'delete' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const active_ref = useRef(true)

  useEffect(() => {
    active_ref.current = true
    return () => {
      active_ref.current = false
    }
  }, [])

  useEffect(() => {
    setNameDraft(tag.title)
    setError(null)
  }, [tag.id, tag.title])

  const color = getTagColor(tag.attributes)

  function update_quick_tags(next_tag: Tag) {
    if (getQuickTagOrder(tag.attributes) === null) {
      return
    }
    on_quick_tags_change(sortQuickTags(quick_tags.map(item => (
      item.id === next_tag.id ? next_tag : item
    ))))
  }

  async function save_name() {
    if (saving !== null) {
      return
    }
    const next_name = name_draft.trim()
    if (next_name === '') {
      setError('名称不能为空')
      return
    }
    if (next_name === tag.title) {
      setNameDraft(tag.title)
      setError(null)
      return
    }
    setSaving('name')
    setError(null)
    try {
      await requestAction('updateTag', {
        id: tag.id,
        data: { title: next_name },
      })
      if (!active_ref.current) {
        return
      }
      const next_tag = { ...tag, title: next_name }
      setNameDraft(next_name)
      on_tag_changed(next_tag)
      update_quick_tags(next_tag)
    } catch (save_error) {
      console.error('保存 tag 名称失败', save_error)
      if (active_ref.current) {
        setError('保存名称失败，请检查名称是否重复')
      }
    } finally {
      if (active_ref.current) {
        setSaving(null)
      }
    }
  }

  async function change_color(next_color: QuickTagColor | null) {
    if (saving !== null) {
      return
    }
    if (next_color === color) {
      return
    }
    setSaving('color')
    setError(null)
    const attributes = withTagColor(tag.attributes, next_color)
    try {
      await requestAction('updateTag', {
        id: tag.id,
        data: { attributes: { tag_color: next_color } },
      })
      if (!active_ref.current) {
        return
      }
      const next_tag = { ...tag, attributes }
      on_tag_changed(next_tag)
      update_quick_tags(next_tag)
    } catch (save_error) {
      console.error('保存 tag 颜色失败', save_error)
      if (active_ref.current) {
        setError('保存颜色失败')
      }
    } finally {
      if (active_ref.current) {
        setSaving(null)
      }
    }
  }

  async function delete_tag() {
    if (saving !== null) {
      return
    }
    const confirmed = await appConfirm(
      `确定删除 tag「${tag.title}」吗？该 tag 会从所有 item 上移除，且无法恢复。`,
      {
        title: '删除标签',
        confirmLabel: '删除',
        tone: 'danger',
      },
    )
    if (!confirmed) {
      return
    }
    setSaving('delete')
    setError(null)
    try {
      await requestAction('deleteTag', { tag_id: tag.id })
      if (!active_ref.current) {
        return
      }
      on_quick_tags_change(quick_tags.filter(item => item.id !== tag.id))
      on_tag_deleted(tag.id)
    } catch (delete_error) {
      console.error('删除 tag 失败', delete_error)
      if (active_ref.current) {
        setError('删除 tag 失败')
      }
    } finally {
      if (active_ref.current) {
        setSaving(null)
      }
    }
  }

  const busy = saving !== null

  return (
    <section className="tag-manager-info">
      <form
        className="tag-manager-name-form"
        onSubmit={event => {
          event.preventDefault()
          void save_name()
        }}
      >
        <label className="tag-manager-name-field">
          <span>名称</span>
          <input
            type="text"
            aria-label="tag 名称"
            value={name_draft}
            disabled={busy}
            onChange={event => setNameDraft(event.target.value)}
          />
        </label>
        <Button
          type="submit"
          className="tag-manager-name-save"
          color-theme="primary"
          showShadow={false}
          disabled={busy || name_draft.trim() === tag.title}
        >保存名称</Button>
        <Button
          type="button"
          className="tag-manager-name-delete"
          color-theme="danger"
          showShadow={false}
          disabled={busy}
          onClick={() => { void delete_tag() }}
        >{saving === 'delete' ? '删除中…' : '删除'}</Button>
      </form>

      <div className="tag-manager-info-controls">
        <div className="tag-manager-color-field">
          <span>颜色</span>
          <div className="tag-manager-color-options" role="group" aria-label="tag 颜色">
            <button
              type="button"
              className={`tag-manager-color-option is-none ${color === null ? 'is-selected' : ''}`}
              aria-label="设为无色"
              title="无色"
              aria-pressed={color === null}
              disabled={busy}
              onClick={() => { void change_color(null) }}
            ></button>
            {QUICK_TAG_COLORS.map(option => (
              <button
                type="button"
                key={option}
                className={`tag-manager-color-option ${color === option ? 'is-selected' : ''}`}
                style={{ '--tag-color': QUICK_TAG_COLOR_HEX[option] } as CSSProperties}
                aria-label={`设为${QUICK_TAG_COLOR_LABELS[option]}`}
                title={QUICK_TAG_COLOR_LABELS[option]}
                aria-pressed={color === option}
                disabled={busy}
                onClick={() => { void change_color(option) }}
              ></button>
            ))}
          </div>
        </div>
      </div>

      {error !== null && (
        <div className="tag-manager-info-error" role="alert">{error}</div>
      )}
    </section>
  )
}
