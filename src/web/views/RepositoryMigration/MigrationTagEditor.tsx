import { useEffect, useId, useRef, useState } from 'react'

import type { Tag, TagID } from 'server/core/Tag'
import { requestAction } from 'web/api/action'
import TagSearchPicker from 'web/components/TagSearchPicker'

import { TagStickerIcon } from '../sidebar-tag-sticker'
import { normalize_extra_migration_tags } from './migration'

function error_message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export default function MigrationTagEditor({
  tags,
  onChange,
  disabled,
}: {
  tags: readonly string[]
  onChange: (next: string[]) => void
  disabled: boolean
}) {
  const [open, setOpen] = useState(false)
  const [add_error, setAddError] = useState('')
  const [tag_id_by_name, setTagIdByName] = useState<Record<string, TagID>>({})
  const root_ref = useRef<HTMLDivElement>(null)
  const panel_id = useId()

  useEffect(() => {
    if (disabled) {
      setOpen(false)
      setAddError('')
    }
  }, [disabled])

  useEffect(() => {
    if (!open) return
    function on_pointer_down(event: PointerEvent) {
      if (!(event.target instanceof Node)) return
      if (root_ref.current?.contains(event.target)) return
      setOpen(false)
    }
    document.addEventListener('pointerdown', on_pointer_down, true)
    return () => {
      document.removeEventListener('pointerdown', on_pointer_down, true)
    }
  }, [open])

  const selected_tag_ids = tags.flatMap(name => {
    const tag_id = tag_id_by_name[name.toLowerCase()]
    return tag_id === undefined ? [] : [tag_id]
  })

  async function remember_known_tag_ids(names: readonly string[]) {
    const entries = await Promise.all(names.map(async name => {
      try {
        const tag = await requestAction('getTagByName', name)
        return tag === null ? null : [name.toLowerCase(), tag.id] as const
      } catch (error) {
        console.error('读取迁移标签信息失败', error)
        return null
      }
    }))
    setTagIdByName(current => {
      const next = { ...current }
      for (const entry of entries) {
        if (entry !== null) next[entry[0]] = entry[1]
      }
      return next
    })
  }

  function add_name(raw_name: string) {
    let normalized: string | undefined
    try {
      normalized = normalize_extra_migration_tags([raw_name])[0]
    } catch (error) {
      setAddError(error_message(error))
      return
    }
    setAddError('')
    if (normalized === undefined) return
    if (tags.some(name => name.toLowerCase() === normalized.toLowerCase())) return
    onChange([...tags, normalized])
  }

  function pick_tag(tag: Tag) {
    setTagIdByName(current => ({
      ...current,
      [tag.name.toLowerCase()]: tag.id,
    }))
    add_name(tag.name)
  }

  function remove_tag(name: string) {
    onChange(tags.filter(current => current !== name))
  }

  return (
    <div ref={root_ref} className="v3-migration-tags">
      <div className="v3-migration-tags-head">
        <span className="v3-migration-tags-label">本次额外迁移标签（可选）</span>
        <button
          type="button"
          className="v3-migration-tag-add"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? panel_id : undefined}
          disabled={disabled}
          onClick={() => {
            const next_open = !open
            setOpen(next_open)
            setAddError('')
            if (next_open) void remember_known_tag_ids(tags)
          }}
        >
          + 添加标签
        </button>
      </div>

      {tags.length > 0
        ? (
          <div
            className="v3-migration-tag-list"
            role="group"
            aria-label="本次额外迁移标签"
          >
            {tags.map(name => (
              <span key={name.toLowerCase()} className="v3-migration-tag-chip">
                <TagStickerIcon className="v3-migration-tag-chip-icon" />
                <span className="v3-migration-tag-chip-label">{name}</span>
                <button
                  type="button"
                  className="v3-migration-tag-chip-remove"
                  aria-label={`移除本次迁移标签 ${name}`}
                  title={`移除 ${name}`}
                  disabled={disabled}
                  onClick={() => remove_tag(name)}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )
        : (
          <p className="v3-migration-tags-empty">
            未选择额外标签，只使用固定的 v3_migrated 标记。
          </p>
        )}

      {open && !disabled && (
        <div
          id={panel_id}
          className="v3-migration-tag-picker"
          role="dialog"
          aria-label="添加本次额外迁移标签"
        >
          <TagSearchPicker
            selected_tag_ids={selected_tag_ids}
            exclude_selected
            on_pick={pick_tag}
            on_create={add_name}
            on_escape={() => setOpen(false)}
            auto_focus
            placeholder="搜索或输入新标签…"
            aria_label="搜索或添加本次额外迁移标签"
          />
          <div className="v3-migration-tag-picker-footer">
            <p>
              可搜索当前 v2 仓库的标签，也可输入新名称后按 Enter 添加；
              可连续添加多个，开始迁移前不会在仓库中创建标签。
            </p>
            <button type="button" onClick={() => setOpen(false)}>完成</button>
          </div>
        </div>
      )}

      {add_error !== '' && (
        <p className="v3-migration-tag-error" role="alert">{add_error}</p>
      )}
      <p className="v3-migration-tag-note">
        v3 新 Item 从创建时就带上这些标签，v2 原 Item 在迁移成功后追加，不修改其 update_date；所有选中根及其全部子项都会加上。
      </p>
    </div>
  )
}
