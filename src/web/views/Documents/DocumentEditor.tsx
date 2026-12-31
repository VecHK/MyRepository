import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useStore } from 'zustand'
import type { DocumentNode, ItemID } from '../../../shared/item'
import { appAlert, appConfirm } from '../../components/WindowDialog'
import { TicksSlider } from '../../components/TicksSlider/TicksSlider'
import type { MenuPoint } from '../Library/types'
import ItemRenamePopover from '../Library/shared/ItemRenamePopover'
import {
  DEFAULT_DOCUMENT_FONT_SIZE,
  DOCUMENT_FONT_SIZE_TICKS,
  type DocumentFontSize,
} from '../QueryViews/query-view-data'
import { getDraft, mapSelection } from './drafts'
import type { TreeIndex } from './tree'

function PlainTextEditor({ value, fontSize, onChange, onComposition, active }: {
  active: boolean
  value: string
  fontSize: DocumentFontSize
  onChange(value: string): void
  onComposition(composing: boolean): void
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const composing = useRef(false)
  useLayoutEffect(() => {
    const input = ref.current
    if (!input || composing.current || input.value === value) return
    const { scrollTop, scrollLeft, selectionStart, selectionEnd, selectionDirection } = input
    const [start, end] = mapSelection(input.value, value, selectionStart, selectionEnd)
    input.value = value
    input.setSelectionRange(start, end, selectionDirection)
    input.scrollTop = scrollTop
    input.scrollLeft = scrollLeft
  }, [value])
  return (
    <textarea
      ref={ref}
      autoFocus={active}
      className="document-text"
      aria-label="文档正文"
      spellCheck={false}
      style={{ fontSize: `${fontSize}px` }}
      defaultValue={value}
      placeholder="开始写作…"
      onCompositionStart={() => {
        composing.current = true
        onComposition(true)
      }}
      onCompositionEnd={event => {
        composing.current = false
        onChange(event.currentTarget.value)
        onComposition(false)
      }}
      onChange={event => { if (!composing.current) onChange(event.currentTarget.value) }}
    />
  )
}

const statusLabels = {
  loading: '读取中…', 'load-error': '读取失败', saved: '已保存', dirty: '未保存',
  saving: '保存中…', failed: '保存失败，草稿已保留', conflict: '其他窗口已修改此文档',
}

export default function DocumentEditor({
  id,
  active = true,
  tree,
  fontSize = DEFAULT_DOCUMENT_FONT_SIZE,
  onFontSizeChange,
  onRename,
}: {
  id: ItemID
  active?: boolean
  tree?: TreeIndex
  fontSize?: DocumentFontSize
  onFontSizeChange?(size: DocumentFontSize): void
  onRename(node: DocumentNode, title: string): void
}) {
  const [draft] = useState(() => getDraft(id))
  const { content, status } = useStore(draft.store)
  const [rename, setRename] = useState<MenuPoint | null>(null)
  const [previewFontSize, setPreviewFontSize] = useState<DocumentFontSize | null>(null)
  const effectiveFontSize = previewFontSize ?? fontSize
  const node = tree?.nodes.get(id)
  const path = tree?.path(id).slice(0, -1).map(parent => parent.title) ?? []

  useEffect(() => {
    setPreviewFontSize(null)
  }, [fontSize])

  const [editor] = useState(() => Symbol())
  useEffect(() => draft.attach(editor), [draft, editor])
  useEffect(() => {
    if (!active) return
    function save(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void draft.flush()
      }
    }
    window.addEventListener('keydown', save)
    return () => window.removeEventListener('keydown', save)
  }, [draft, active])

  async function reload() {
    if (await appConfirm('载入最新版本会丢弃当前草稿。确定继续吗？', { confirmLabel: '载入最新版本' })) {
      void draft.load()
    }
  }

  return (
    <main className="main-view document-editor">
      <header>
        <div className="document-path">
          {path.length > 0 && <span>{path.join(' / ')} / </span>}
          <button type="button" disabled={!node} title="重新命名" onClick={event => {
            const rect = event.currentTarget.getBoundingClientRect()
            setRename({ x: rect.left, y: rect.bottom })
          }}>{node?.title ?? '文档'}</button>
        </div>
        <div className="document-font-size">
          <span className="document-font-size-label">字号</span>
          <TicksSlider
            ticks={DOCUMENT_FONT_SIZE_TICKS}
            value={effectiveFontSize}
            onSlideUpdate={size => setPreviewFontSize(size)}
            onChange={size => {
              setPreviewFontSize(null)
              onFontSizeChange?.(size)
            }}
            trackWidth={124}
            ariaLabel="文档字体大小"
          />
        </div>
        <span role="status" className="document-status">{statusLabels[status]}</span>
        {status === 'failed' && <button onClick={() => void draft.flush()}>重试保存</button>}
        {status === 'conflict' && <>
          <button onClick={async () => {
            try {
              await navigator.clipboard.writeText(content)
              await appAlert('已复制本地草稿')
            } catch {
              await appAlert('请在编辑器中全选并复制草稿')
            }
          }}>复制草稿</button>
          <button onClick={reload}>载入最新版本</button>
        </>}
      </header>
      {status === 'load-error' ? (
        <div className="document-message" role="alert">
          找不到文档或读取失败。<button onClick={() => void draft.load()}>重新加载</button>
        </div>
      ) : status !== 'loading' && (
        <PlainTextEditor
          active={active}
          value={content}
          fontSize={effectiveFontSize}
          onChange={value => draft.edit(value)}
          onComposition={composing => draft.setComposing(composing, editor)}
        />
      )}
      {rename && node && <ItemRenamePopover item={node} point={rename}
        on_cancel={() => setRename(null)} on_submit={title => {
          setRename(null)
          onRename(node, title)
        }} />}
    </main>
  )
}
