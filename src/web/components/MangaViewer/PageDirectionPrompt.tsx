import type { PageDirection } from 'web/utils/page-direction'

type Props = {
  saving: boolean
  error: unknown
  on_select: (direction: PageDirection) => void
  on_cancel: () => void
}

function error_text(error: unknown): string | null {
  if (error === null || error === undefined) {
    return null
  }
  return error instanceof Error ? error.message : String(error)
}

export default function PageDirectionPrompt({
  saving,
  error,
  on_select,
  on_cancel,
}: Props) {
  const message = error_text(error)

  return (
    <div
      className="manga-direction-backdrop"
      role="presentation"
      onPointerDown={event => event.stopPropagation()}
      onPointerUp={event => event.stopPropagation()}
      onClick={event => event.stopPropagation()}
    >
      <div
        className="manga-direction-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="manga-direction-title"
      >
        <h2 id="manga-direction-title">设置阅读方向</h2>
        <p>这是从右往左翻页的项目吗？</p>
        {message !== null && (
          <div className="manga-direction-error">{message}</div>
        )}
        <div className="manga-direction-actions">
          <button
            type="button"
            disabled={saving}
            onClick={() => on_select('rtl')}
          >RTL 从右往左</button>
          <button
            type="button"
            disabled={saving}
            onClick={() => on_select('ltr')}
          >LTR 从左往右</button>
          <button
            type="button"
            disabled={saving}
            onClick={on_cancel}
          >退出</button>
        </div>
      </div>
    </div>
  )
}
