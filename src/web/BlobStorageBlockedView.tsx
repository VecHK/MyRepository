import type {
  BlobIntegrityIncident,
  BlobStorageFaultKind,
  BlobStorageFaultOperation,
  BlobStorageStatus,
} from '../shared/blob-health'
import './ServerGate.css'

const FAULT_LABELS: Record<BlobStorageFaultKind, string> = {
  'pack-missing': 'Pack 文件缺失',
  'pack-unreadable': 'Pack 文件不可读',
  'pack-size': 'Pack 文件大小异常',
  'pack-header': 'Pack 头/CRC 异常',
  'record-header': 'Pack 记录头异常',
  'payload-hash': 'Payload 内容校验不符',
  'pack-layout': 'Pack 布局异常',
  'pack-io': 'Pack 写入 I/O 异常',
  'block-marker': '封锁标记异常',
}

const INCIDENT_LABELS: Record<BlobIntegrityIncident['kind'], string> = {
  'pack-header': 'Pack 头',
  'record-header': '记录头',
  'payload-hash': 'Payload 哈希',
  'loose-hash': '旧独立文件哈希',
}

const OPERATION_LABELS: Record<BlobStorageFaultOperation, string> = {
  read: '读取',
  write: '写入',
  scan: '轻量扫描',
  verify: '深度校验',
  clean: '清理',
  import: '导入',
  startup: '启动',
}

function format_time(value: number): string {
  return new Date(value).toLocaleString('zh-CN', { hour12: false })
}

function format_hash(value: string | null): string {
  return value === null ? '—' : `$blob_${value}`
}

export default function BlobStorageBlockedView({
  status,
  skipping,
  error,
  on_skip,
  on_recheck,
}: {
  status: BlobStorageStatus
  skipping: boolean
  error: string
  on_skip: () => void
  on_recheck: () => void
}) {
  const fault = status.fault
  return (
    <main className="blob-blocked" role="main">
      <article className="blob-blocked-card">
        <p className="blob-blocked-eyebrow">MYREPOSITORY · BLOB STORAGE BLOCKED</p>
        <h1>Blob 存储已封锁</h1>
        <p className="blob-blocked-lead">
          检测到已登记的 Pack 存在异常。为避免继续读写可能损坏的数据，服务已停止接受其他接口请求。
          请先修复 Pack（通常从冷备份恢复），再继续使用仓库。
        </p>
        {fault === null
          ? <p role="alert">当前没有活动故障详情，但服务仍处于封锁状态。</p>
          : (
            <dl className="blob-blocked-details">
              <dt>发生时间</dt><dd>{format_time(fault.detected_at)}</dd>
              <dt>触发操作</dt><dd>{OPERATION_LABELS[fault.operation]}</dd>
              <dt>故障类型</dt><dd>{FAULT_LABELS[fault.kind]}</dd>
              <dt>Pack ID</dt><dd><code>{fault.pack_id ?? '—'}</code></dd>
              <dt>Blob ID</dt><dd><code>{format_hash(fault.blob_id)}</code></dd>
              <dt>用途</dt><dd>{fault.purpose ?? '—'}</dd>
              <dt>文件路径</dt><dd><code>{fault.path ?? '—'}</code></dd>
              <dt>错误</dt><dd>{fault.message}</dd>
              {fault.cause !== null && <><dt>底层原因</dt><dd>{fault.cause}</dd></>}
              {fault.incident_id !== null && <><dt>损坏记录</dt><dd>#{fault.incident_id}</dd></>}
            </dl>
          )}
        {status.persistence_error !== null && (
          <p className="blob-blocked-warning" role="alert">{status.persistence_error}</p>
        )}
        <div className="blob-blocked-actions">
          <button type="button" onClick={on_recheck} disabled={skipping}>重新检查状态</button>
          <button type="button" className="blob-blocked-skip" onClick={on_skip} disabled={skipping}>
            {skipping ? '正在跳过…' : '跳过本次封锁并进入'}
          </button>
        </div>
        <p className="blob-blocked-hint">
          “跳过”只会解除当前封锁，不会清除已知损坏记录。再次访问仍有故障的 Pack 会立即重新封锁；
          静默内容损坏需要修复后成功完成一次深度校验才会解除。
        </p>
        {error !== '' && <p className="blob-blocked-warning" role="alert">{error}</p>}
        {status.recent_integrity_incidents.length > 0 && (
          <section className="blob-blocked-incidents" aria-label="最近静默损坏记录">
            <h2>最近静默损坏记录</h2>
            <div className="blob-blocked-table-wrap">
              <table>
                <thead><tr><th>时间</th><th>类型</th><th>Pack</th><th>Blob</th><th>说明</th></tr></thead>
                <tbody>
                  {status.recent_integrity_incidents.map(incident => (
                    <tr key={incident.id}>
                      <td>{format_time(incident.detected_at)}</td>
                      <td>{INCIDENT_LABELS[incident.kind]}</td>
                      <td><code>{incident.pack_id ?? '—'}</code></td>
                      <td><code>{format_hash(incident.blob_id)}</code></td>
                      <td>{incident.message}{incident.resolved_at !== null ? '（已解决）' : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </article>
    </main>
  )
}
