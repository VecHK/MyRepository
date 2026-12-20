import { useEffect } from 'react'

import TarDownloadPopover from './TarDownloadPopover'
import { useTarDownloadStore } from './tar-download-store'

const LEAVE_CONFIRM_MESSAGE =
  '当前有下载文件，关闭/刷新后会丢失下载进度，你确定吗'

export default function TarDownloadLayer() {
  const sessions = useTarDownloadStore(state => state.sessions)
  const cancel = useTarDownloadStore(state => state.cancel)
  const set_concurrency = useTarDownloadStore(state => state.set_concurrency)
  const has_active_download = sessions.some(session => session.status === 'running')

  useEffect(() => {
    if (!has_active_download) {
      return
    }
    function on_before_unload(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = LEAVE_CONFIRM_MESSAGE
    }
    window.addEventListener('beforeunload', on_before_unload)
    return () => window.removeEventListener('beforeunload', on_before_unload)
  }, [has_active_download])

  return (
    <>
      {sessions.map(session => (
        <TarDownloadPopover
          key={session.id}
          session={session}
          on_cancel={() => cancel(session.id)}
          on_concurrency_change={value => set_concurrency(session.id, value)}
        />
      ))}
    </>
  )
}
