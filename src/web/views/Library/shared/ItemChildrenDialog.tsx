import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { parseRawItems } from 'server/core/Item'
import type { Item, Item_raw } from 'server/core/Item'
import { fileId2Url, requestAction } from 'web/api/action'

import { getChildrenCount } from '../display'
import { orderGalleryChildItems } from './gallery-items'
import './ItemChildrenDialog.scss'

export default function ItemChildrenDialog({
  item,
  on_close,
}: {
  item: Item
  on_close: () => void
}) {
  const title_id = useId()
  const close_ref = useRef<HTMLButtonElement>(null)
  const previous_focus_ref = useRef<HTMLElement | null>(null)
  const [children, setChildren] = useState<Item[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reload_key, setReloadKey] = useState(0)
  const child_ids = Array.isArray(item.original) ? item.original : []

  useEffect(() => {
    previous_focus_ref.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
    const timer = window.setTimeout(() => {
      close_ref.current?.focus()
    }, 0)
    return () => {
      window.clearTimeout(timer)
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

  useEffect(() => {
    let active = true
    setChildren(null)
    setError(null)
    if (child_ids.length === 0) {
      setChildren([])
      return
    }

    void requestAction('getItems', child_ids).then(raw_children => {
      if (!active) {
        return
      }
      const fetched = parseRawItems(raw_children as unknown as Item_raw[])
      setChildren(orderGalleryChildItems(child_ids, fetched))
    }, load_error => {
      console.error('加载子Item失败', load_error)
      if (active) {
        setError('加载子Item失败')
      }
    })

    return () => {
      active = false
    }
    // The source item and the retry key define which children should be loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item, reload_key])

  const shown_count = children === null ? child_ids.length : children.length
  const visible_children = children ?? []

  return createPortal(
    <div
      className="item-children-backdrop"
      role="presentation"
      onClick={event => {
        event.stopPropagation()
        on_close()
      }}
    >
      <div
        className="item-children-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={title_id}
        onClick={event => event.stopPropagation()}
      >
        <div className="item-children-head">
          <div className="item-children-heading">
            <h2 id={title_id}>浏览子Item</h2>
            <div className="item-children-subtitle">
              <span title={item.title}>{item.title}</span>
              {' · '}
              共 {shown_count} 个
            </div>
          </div>
          <button
            ref={close_ref}
            type="button"
            className="item-children-close"
            onClick={on_close}
          >关闭</button>
        </div>
        <div className="item-children-body">
          {children === null && error === null
            ? (
              <div className="item-children-message">加载中…</div>
            )
            : error !== null
              ? (
                <div className="item-children-message is-error" role="alert">
                  <span>{error}</span>
                  <button
                    type="button"
                    className="item-children-retry"
                    onClick={() => setReloadKey(key => key + 1)}
                  >重试</button>
                </div>
              )
              : visible_children.length === 0
                ? <div className="item-children-message">没有子Item</div>
                : (
                  <ol className="item-children-list" aria-label="子Item列表">
                    {visible_children.map((child, index) => {
                      const children_count = getChildrenCount(child)
                      return (
                        <li className="item-children-row" key={child.id}>
                          <span className="item-children-index">{index + 1}</span>
                          {child.cover !== null
                            ? (
                              <img
                                className="item-children-cover"
                                src={fileId2Url(child.cover)}
                                alt=""
                                loading="lazy"
                                decoding="async"
                              />
                            )
                            : <div className="item-children-cover is-placeholder" aria-hidden="true" />}
                          <div className="item-children-info">
                            <div className="item-children-title" title={child.title}>
                              {child.title}
                            </div>
                            <div className="item-children-meta">
                              <span>ID {child.id}</span>
                              {children_count > 0 && (
                                <span>{children_count} 个子Item</span>
                              )}
                            </div>
                          </div>
                        </li>
                      )
                    })}
                  </ol>
                )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
