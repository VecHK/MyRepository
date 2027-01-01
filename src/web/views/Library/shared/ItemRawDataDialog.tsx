import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { isAxiosError } from 'axios'

import { ITEM_ALIAS_PATTERN, type Item } from '../../../../shared/item'
import { requestAction } from 'web/api/action'
import { itemCache } from 'web/api/item-store'
import { JsonView, collapseAllNested, defaultStyles } from 'react-json-view-lite'
import 'react-json-view-lite/dist/index.css'

import Button from '../../../components/Button'
import './ItemRawDataDialog.scss'

function toRawItem(item: Item) {
  return {
    ...item,
    release_date: item.release_date === null
      ? null
      : item.release_date.toISOString(),
    create_date: item.create_date.toISOString(),
    update_date: item.update_date.toISOString(),
  }
}

const RAW_DATA_VIEW_STYLES = {
  ...defaultStyles,
  container: `${defaultStyles.container} item-raw-data-json`,
  stringValue: `${defaultStyles.stringValue} item-raw-data-json-string`,
}

export function ItemIdentity({ item, onSaved }: { item: Item, onSaved: (item: Item) => void }) {
  const [draft, setDraft] = useState(item.alias ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const hint = useId()
  const alias = draft.trim().toLowerCase() || null
  const reserved = item.alias?.startsWith('sys/')
  const invalid = alias && (!ITEM_ALIAS_PATTERN.test(alias) || alias.startsWith('sys/'))

  async function save() {
    if (reserved || invalid || saving || alias === item.alias) return
    setSaving(true)
    setError(null)
    try {
      await requestAction('updateItem', { id: item.id, data: { alias } }, item)
      // updateItem refreshes the cache. Keep the acknowledged value even if
      // that secondary read failed.
      onSaved({ ...(itemCache.get(item.id) ?? item), alias })
      setDraft(alias ?? '')
    } catch (error) {
      const message = isAxiosError(error) ? error.response?.data?.message : undefined
      setError(message ?? (error instanceof Error ? error.message : '保存失败'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="item-identity">
      <div>全局 ID <code>{item.global_id}</code></div>
      {reserved
        ? <div>系统别名 <code>{item.alias}</code>（只读）</div>
        : <>
          <form onSubmit={event => { event.preventDefault(); void save() }}>
            <label>别名
              <input value={draft} disabled={saving} spellCheck={false} placeholder="例如 books/favorites"
                aria-describedby={hint} aria-invalid={!!invalid}
                onChange={event => { setDraft(event.target.value); setError(null) }} />
            </label>
            <Button type="submit" showShadow={false} disabled={saving || !!invalid || alias === item.alias}>
              {saving ? '保存中…' : alias === null && item.alias ? '清除别名' : '保存别名'}
            </Button>
          </form>
          <span id={hint}>用 / 分段，每段以小写字母或数字开头，可含 .、_、-。sys/ 为系统保留，留空可清除别名。</span>
          {error && <span role="alert">保存别名失败：{error}</span>}
        </>}
    </section>
  )
}

export default function ItemRawDataDialog({
  item: initialItem,
  on_close,
}: {
  item: Item
  on_close: () => void
}) {
  const [item, setItem] = useState(initialItem)
  const title_id = useId()
  const close_ref = useRef<HTMLButtonElement>(null)
  const previous_focus_ref = useRef<HTMLElement | null>(null)
  const raw_data = useMemo(() => toRawItem(item), [item])

  useEffect(() => {
    previous_focus_ref.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
    close_ref.current?.focus()
    return () => {
      const previous = previous_focus_ref.current
      if (previous !== null && previous.isConnected) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [])

  useEffect(() => {
    function on_key_down(event: KeyboardEvent) {
      if (event.key !== 'Escape') {
        return
      }
      event.preventDefault()
      on_close()
    }
    window.addEventListener('keydown', on_key_down)
    return () => window.removeEventListener('keydown', on_key_down)
  }, [on_close])

  return createPortal(
    <div
      className="item-raw-data-backdrop"
      role="presentation"
      onClick={event => {
        event.stopPropagation()
        on_close()
      }}
    >
      <div
        className="item-raw-data-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={title_id}
        onClick={event => event.stopPropagation()}
      >
        <div className="item-raw-data-head">
          <div className="item-raw-data-heading">
            <h2 id={title_id}>原始数据</h2>
            <div className="item-raw-data-subtitle">
              {item.title} · ID {item.id}
            </div>
          </div>
          <Button
            ref={close_ref}
            color-theme="normal"
            showShadow={false}
            className="item-raw-data-close"
            onClick={on_close}
          >关闭</Button>
        </div>
        <div className="item-raw-data-body">
          <ItemIdentity item={item} onSaved={setItem} />
          <JsonView
            data={raw_data}
            style={RAW_DATA_VIEW_STYLES}
            shouldExpandNode={collapseAllNested}
            clickToExpandNode
            aria-label={`${item.title} 的原始数据`}
          />
        </div>
      </div>
    </div>,
    document.body,
  )
}
