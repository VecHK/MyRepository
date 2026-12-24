import { useEffect, useState } from 'react'

import { requestAction } from 'web/api/action'
import BlobManagement from './BlobManagement'
import type { Item } from '../../../shared/item'

type ServerStatus = {
  tag_count: number
  item_count: number
}

export default function HomeServerStatus({ open }: { open(item: Item): void }) {
  const [status, setStatus] = useState<ServerStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)

  useEffect(() => {
    let active = true
    requestAction('getServerStatus').then(result => {
      if (!active) {
        return
      }
      setStatus(result)
      setLoading(false)
    }).catch(error => {
      console.error('读取服务器运行状况失败', error)
      if (!active) {
        return
      }
      setError(true)
      setLoading(false)
    })
    return () => {
      active = false
    }
  }, [])

  return (
    <section className="home-shelf home-server-status">
      <div className="home-shelf-header">
        <div>
          <h2>信息展示</h2>
          <p>服务器运行状况</p>
        </div>
      </div>
      {loading
        ? <div className="home-shelf-message">加载中…</div>
        : error
          ? <div className="home-shelf-message home-shelf-error">加载失败</div>
          : status !== null && (
            <div className="home-server-status-cards">
              <div className="home-server-status-card">
                <span>Tag数量</span>
                <strong>{status.tag_count.toLocaleString()}</strong>
              </div>
              <div className="home-server-status-card">
                <span>Item数量</span>
                <strong>{status.item_count.toLocaleString()}</strong>
              </div>
              <BlobManagement open={open} />
            </div>
          )}
    </section>
  )
}
