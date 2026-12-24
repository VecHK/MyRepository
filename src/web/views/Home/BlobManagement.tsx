import { sizeText, useBlobGc } from './blob-gc'
import '../BlobClean/index.scss'

/** Home summary card. Management itself lives at the routed /blobs-clean page. */
export default function BlobManagement({ onOpen }: { onOpen(): void }) {
  const status = useBlobGc()
  if (!status) {
    return (
      <button className="home-server-status-card gc-card" onClick={onOpen}>
        <span>Blob 存储</span>
        <strong>读取中…</strong>
        <span>管理 ›</span>
      </button>
    )
  }
  return (
    <button className="home-server-status-card gc-card" onClick={onOpen}>
      <span>Blob 存储 · 已登记 {status.registered.toLocaleString()} 个 · {status.policy.auto_cleanup_days ? `${status.policy.auto_cleanup_days} 天后清理` : '不定时清理'}</span>
      <strong>{sizeText(status.bytes)}</strong>
      <span>{status.unused} 个无引用文件 · 可释放 {sizeText(status.unused_bytes)}　管理 ›</span>
      <small>{status.error || (status.task ? `${status.task === 'scan' ? '扫描文件' : status.task === 'rebuild' ? '重建引用索引' : '清理文件'} · ${status.progress}` : status.scanned_at ? `上次扫描 ${new Date(status.scanned_at).toLocaleString('zh-CN', { hour12: false })}` : '等待首次扫描')}</small>
    </button>
  )
}
