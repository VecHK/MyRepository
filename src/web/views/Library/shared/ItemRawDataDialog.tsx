import { useEffect, useId, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'

import type { Item } from '../../../../shared/item'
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

export default function ItemRawDataDialog({
  item,
  on_close,
}: {
  item: Item
  on_close: () => void
}) {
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
