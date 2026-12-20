import { useMemo } from 'react'

import { itemID } from 'server/core/Item'
import type { Item } from 'server/core/Item'

import type { MenuPoint } from '../types'
import TarDownloadPopover from './TarDownloadPopover'
import type { TarDownloadProgress } from './download'
import './TarDownloadPreviewPage.scss'

const PREVIEW_PROGRESS: TarDownloadProgress = {
  phase: 'downloading',
  completed: 3,
  total: 10,
}

const PREVIEW_ITEM = {
  id: itemID(0),
  title: '示例 Item',
} as unknown as Item

export default function TarDownloadPreviewPage() {
  const point = useMemo<MenuPoint>(() => ({
    x: Math.round(window.innerWidth / 2),
    y: Math.round(window.innerHeight * 0.64),
  }), [])

  return (
    <div className="tar-download-preview-page">
      <div className="tar-download-preview-note">
        静态预览：进度固定，不会开始下载
      </div>
      <TarDownloadPopover
        item={PREVIEW_ITEM}
        point={point}
        on_close={() => undefined}
        preview_progress={PREVIEW_PROGRESS}
      />
    </div>
  )
}
