import { useEffect, useState } from 'react'

const FOG_DELAY_MS = 1000

export default function LibraryFogPlaceholder({
  count,
  view_id,
}: {
  count: number
  view_id: string
}) {
  const is_list = view_id === 'list'
  const slots = Math.min(Math.max(count, 1), is_list ? 12 : 24)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), FOG_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [])

  return (
    <div
      className={[
        'library-fog',
        `library-fog--${is_list ? 'list' : 'grid'}`,
        visible ? '' : 'library-fog--waiting',
      ].filter(Boolean).join(' ')}
      role={visible ? 'status' : undefined}
      aria-label={visible ? '正在加载标签信息' : undefined}
      aria-hidden={visible ? undefined : true}
    >
      {Array.from({ length: slots }, (_, index) => (
        <div
          key={index}
          className="library-fog-item"
          aria-hidden="true"
        />
      ))}
    </div>
  )
}
