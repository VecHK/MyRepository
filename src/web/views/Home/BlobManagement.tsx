import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { itemID, type Item } from '../../../shared/item'
import { formatBlobId, isBlobId } from '../../../shared/blob-id'
import { GC_DAY, GC_PERIODS, type CleanupDays, type GcFilter, type GcHistory } from '../../../shared/blob-gc'
import { blobUrl, requestAction } from '../../api/action'
import { appAlert, appConfirm } from '../../components/AppDialog'
import MenuSelect from '../../components/Menu/MenuSelect'
import { deadline, refreshGc, selectedTotals, sizeText, useBlobGc, type GcStatus, type GcPage, type GcReferences, type Selection } from './blob-gc'
import './blob-management.scss'

const tabs = { unused: '无引用文件', issues: '异常文件', refs: '引用查询', history: '清理记录' }
const tasks = { scan: '扫描文件', rebuild: '重建引用索引', clean: '清理文件' }
const sources: Record<string, string> = { attributes: '属性', document: '文档正文', thumbnail: '缩略图', original: '原文件' }
const purposes: Record<string, string> = { source: '原文件', thumbnail: '缩略图', derived: '派生图', missing: '缺失' }
const policies = [
  { value: null, label: '不定时清理', description: '每天扫描，由你手动清理' },
  ...GC_PERIODS.map(value => ({ value, label: `${value} 天后清理`, description: `连续无引用满 ${value} 天后自动删除` })),
]
const orderOptions = [
  { value: 'largest', label: '大文件优先' }, { value: 'smallest', label: '小文件优先' },
  { value: 'oldest', label: '无引用时间最长' }, { value: 'newest', label: '无引用时间最短' },
] as const
const registration = [{ value: 'all', label: '登记状态' }, { value: 'yes', label: '已登记' }, { value: 'no', label: '未登记' }] as const
const ages = [{ value: 0, label: '全部时长' }, ...GC_PERIODS.map(value => ({ value, label: `满 ${value} 天` }))]
const time = (ms: number) => new Date(ms).toLocaleString('zh-CN', { hour12: false })
const short = (id: string) => `${id.slice(0, 14)}…${id.slice(-5)}`
const emptySelection = (): Selection => ({ all: false, keys: new Map() })
type Tab = keyof typeof tabs
type Open = { open(item: Item): void }

async function run(action: () => Promise<unknown>) {
  try { await action() } catch (error) {
    await appAlert(error instanceof Error ? error.message : '操作失败，请重试')
  } finally { await refreshGc() }
}

async function changePolicy(days: CleanupDays) {
  if (days !== null && !await appConfirm(
    `从现在开始计时，连续无引用满 ${days} 天的文件将在扫描时永久删除，包括原文件和未登记分片。`,
    { title: '启用自动清理', confirmLabel: '启用', tone: 'danger' },
  )) return
  await run(() => requestAction('setBlobGcPolicy', { auto_cleanup_days: days }))
}

function Pager({ page, total, change }: { page: number; total: number; change(page: number): void }) {
  return <div className="gc-tools">
    <button disabled={!page} onClick={() => change(page - 1)}>上一页</button>
    <span>第 {page + 1} 页</span>
    <button disabled={(page + 1) * 50 >= total} onClick={() => change(page + 1)}>下一页</button>
  </div>
}

function Copy({ id }: { id: string }) {
  const [copied, setCopied] = useState(false)
  return <button className="gc-copy" title={id} onClick={async () => {
    try { await navigator.clipboard.writeText(id); setCopied(true) }
    catch { await appAlert(id) }
  }}>{copied ? '已复制' : '复制'}</button>
}

function Files({ tab, status, inspect }: { tab: GcFilter['tab']; status: GcStatus; inspect(id: string): void }) {
  const [filter, setFilter] = useState<GcFilter>({ tab, order: 'largest' })
  const [page, setPage] = useState(0)
  const [data, setData] = useState<GcPage>()
  const [asOf, setAsOf] = useState(Date.now)
  const [selected, setSelected] = useState(emptySelection)
  const [error, setError] = useState(false)
  const unused = tab === 'unused'
  const disabled = !!status.task || !!status.error || !status.ready || data?.scan !== status.scan
  const totals = data && selectedTotals(data, selected)
  useEffect(() => {
    let active = true
    setError(false)
    setData(undefined)
    requestAction('listBlobGcCandidates', { filter, page, as_of: asOf }).then(result => {
      if (active) setData(result)
    }).catch(() => { if (active) setError(true) })
    return () => { active = false }
  }, [filter, page, asOf])

  function update(change: Partial<GcFilter>) {
    setFilter({ ...filter, ...change })
    setPage(0)
    setSelected(emptySelection())
    setAsOf(Date.now())
  }
  function toggle(key: string, bytes: number) {
    const keys = new Map(selected.keys)
    if (keys.has(key)) keys.delete(key)
    else keys.set(key, bytes)
    setSelected({ ...selected, keys })
  }
  async function clean() {
    if (!data || disabled || !totals || totals.count <= 0) return
    const confirmed = await appConfirm(`永久删除选中的 ${totals.count} 个无引用文件，预计释放 ${sizeText(totals.bytes)}。`,
      { title: '清理 Blob', confirmLabel: '永久删除', tone: 'danger' })
    if (!confirmed) return
    await run(() => requestAction('cleanBlobGcCandidates', {
      scan: data.scan, all: selected.all, keys: [...selected.keys.keys()], filter, as_of: asOf,
    }))
    update({})
  }

  const locations = [{ value: '', label: '所有用途' }, ...status.purposes.map(value => ({ value, label: purposes[value] ?? value }))]
  return <>
    <div className="gc-tools">
      <MenuSelect label="用途" value={filter.purpose ?? ''} options={locations} onChange={purpose => update({ purpose })} />
      <MenuSelect label="登记状态" options={registration} value={filter.registered === undefined ? 'all' : filter.registered ? 'yes' : 'no'}
        onChange={value => update({ registered: value === 'all' ? undefined : value === 'yes' })} />
      <MenuSelect label="无引用时长" value={filter.min_days ?? 0} options={ages} onChange={min_days => update({ min_days })} />
      <MenuSelect label="排序" value={filter.order} options={orderOptions} onChange={order => update({ order })} />
      <span>{data && `${data.total} 个文件 · ${sizeText(data.bytes)}`}</span>
    </div>
    <div className="gc-table">
      {!data ? <p>{error ? '读取失败，请重试' : '正在读取…'}</p> : !data.rows.length ? <p>暂无匹配文件</p> : (
        <table><thead><tr>
          {unused && <th><input type="checkbox" aria-label="全选所有匹配文件" disabled={disabled}
            checked={selected.all && !selected.keys.size} onChange={event => setSelected({ all: event.target.checked, keys: new Map() })} /></th>}
          <th>Blob ID</th><th>用途</th><th>大小</th><th>无引用起始时间</th><th>{unused ? '自动清理' : '异常'}</th>
        </tr></thead><tbody>
          {data.rows.map(row => <tr key={`${row.purpose}:${row.blob_id}`}>
            {unused && <td><input type="checkbox" disabled={disabled} aria-label={`选择 ${row.blob_id} ${row.purpose}`}
              checked={selected.all !== selected.keys.has(row.key!)} onChange={() => toggle(row.key!, row.size)} /></td>}
            <td><button className="gc-id" title={row.blob_id} onClick={() => inspect(row.blob_id)}>{short(row.blob_id)}</button>
              <Copy id={row.blob_id} /></td>
            <td>{purposes[row.purpose] ?? row.purpose}{unused && !row.registered && ' · 未登记'}</td>
            <td>{sizeText(row.size)}</td>
            <td>{row.since === null ? '—' : <>{time(row.since)}<small>{Math.max(0, Math.floor((Date.now() - row.since) / GC_DAY))} 天</small></>}</td>
            <td>{unused && row.since !== null ? deadline(row.since, status.policy, Date.now()) : row.issue}</td>
          </tr>)}
        </tbody></table>
      )}
    </div>
    <footer className="gc-tools">
      <Pager page={page} change={setPage} total={data?.total ?? 0} />
      {unused && totals && <>
        <span>已选 {totals.count} 项 · 预计释放 {sizeText(totals.bytes)}</span>
        <button className="gc-danger" disabled={disabled || totals.count <= 0} onClick={clean}>清理选中项</button>
      </>}
    </footer>
  </>
}

function References({ initial, open }: Open & { initial: string }) {
  const [input, setInput] = useState(initial)
  const [query, setQuery] = useState({ id: initial, page: 0 })
  const [data, setData] = useState<GcReferences>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    setData(undefined)
    setError('')
    if (!query.id) return
    requestAction('getBlobReferences', { blob_id: query.id, page: query.page })
      .then(result => { if (active) setData(result) })
      .catch(() => { if (active) setError('查询失败') })
    return () => { active = false }
  }, [query])
  return <>
    <form className="gc-tools" onSubmit={event => {
      event.preventDefault()
      if (!isBlobId(input.trim())) return setError('请输入完整的 Blob ID 或 64 位哈希')
      setQuery({ id: formatBlobId(input.trim()), page: 0 })
    }}>
      <input type="search" aria-label="Blob ID" placeholder="输入 $blob_… 或 64 位哈希" value={input} onChange={event => setInput(event.target.value)} />
      <button>查询引用</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {data && <>
      <div className="gc-info"><code>{data.blob_id}</code> <Copy id={data.blob_id} />
        <p>{data.mime ?? '未登记'} · {sizeText(data.size ?? 0)} · {data.locations.join('、') || '扫描中未找到文件'} · {data.total} 处引用</p>
      </div>
      <div className="gc-table">{data.rows.map(row => (
        <button className="gc-link" key={`${row.id}-${row.source}`} onClick={async () => {
          try { open(await requestAction('getItem', { item_id: itemID(row.id) })) }
          catch { await appAlert('打开引用项目失败') }
        }}><span>#{row.id}　{row.title}</span><span>{sources[row.source]}　›</span></button>
      ))}</div>
      <Pager page={query.page} total={data.total} change={page => setQuery({ ...query, page })} />
    </>}
  </>
}

function summary(job: GcHistory) {
  return `${job.mode === 'auto' ? '自动' : '手动'}清理 · 删除 ${job.removed} · 跳过 ${job.skipped} · 失败 ${job.failed} · 释放 ${sizeText(job.bytes)}`
}

function History() {
  const [page, setPage] = useState(0)
  const [{ rows, total }, setHistory] = useState<{ rows: GcHistory[]; total: number }>({ rows: [], total: 0 })
  useEffect(() => {
    let active = true
    requestAction('listBlobGcHistory', { page }).then(next => { if (active) setHistory(next) })
      .catch(() => { if (active) void appAlert('读取清理记录失败') })
    return () => { active = false }
  }, [page])
  return <>
    <div className="gc-table">{!rows.length && <p>暂无清理记录</p>}
      {rows.map(job => <p key={job.id}>{time(job.started_at)}　{summary(job)}</p>)}
    </div>
    <Pager page={page} total={total} change={setPage} />
  </>
}

function Panel({ status, open, close }: Open & { status: GcStatus; close(): void }) {
  const [tab, setTab] = useState<Tab>('unused')
  const [lookup, setLookup] = useState('')
  const revision = `${status.scan}:${status.latest?.finished_at}`
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented) close()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [close])
  return createPortal(
    <div className="gc-overlay" onMouseDown={event => { if (event.target === event.currentTarget) close() }}>
      <section className="gc-panel" role="dialog" aria-modal="true" aria-label="Blob 存储管理">
        <header className="gc-tools"><h2>Blob 存储管理</h2>
          <button autoFocus aria-label="关闭存储管理" onClick={close}>×</button>
        </header>
        <div className="gc-tools">自动清理
          <MenuSelect label="自动清理" options={policies} value={status.policy.auto_cleanup_days}
            disabled={!status.configurable} onChange={changePolicy} menuClass="gc-policy-menu" />
          <button disabled={!!status.task} onClick={() => run(() => requestAction('scanBlobGc'))}>重新扫描</button>
          <button disabled={!!status.task} onClick={() => run(() => requestAction('rebuildBlobReferences'))}>重建引用索引</button>
          <span aria-live="polite">{status.task ? `${tasks[status.task]} · ${status.progress}` : status.scanned_at ? `上次扫描 ${time(status.scanned_at)}` : '等待首次扫描'}</span>
        </div>
        {status.error && <p role="alert">{status.error}</p>}
        {status.latest && <div className="gc-note">{summary(status.latest)}</div>}
        <nav className="gc-tools">{(Object.keys(tabs) as Tab[]).map(key => (
          <button key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>
            {tabs[key]} {key === 'unused' ? status.unused : key === 'issues' ? status.issues : ''}
          </button>
        ))}</nav>
        {tab === 'history' ? <History key={revision} /> : tab === 'refs'
          ? <References initial={lookup} open={item => { close(); open(item) }} />
          : <Files key={`${revision}:${tab}`} status={status} tab={tab} inspect={id => { setLookup(id); setTab('refs') }} />}
      </section>
    </div>, document.body,
  )
}

export default function BlobManagement({ open }: Open) {
  const status = useBlobGc()
  const [visible, setVisible] = useState(false)
  if (!status) return <button className="home-server-status-card" onClick={refreshGc}>刷新 Blob 统计</button>
  return <>
    <button className="home-server-status-card gc-card" onClick={() => { setVisible(true); void refreshGc() }}>
      <span>Blob 存储 · 已登记 {status.registered.toLocaleString()} 个 · {status.policy.auto_cleanup_days ? `${status.policy.auto_cleanup_days} 天后清理` : '不定时清理'}</span>
      <strong>{sizeText(status.bytes)}</strong>
      <span>{status.unused} 个无引用文件 · 可释放 {sizeText(status.unused_bytes)}　管理 ›</span>
      <small>{status.error || (status.task ? `${tasks[status.task]} · ${status.progress}` : status.scanned_at ? `上次扫描 ${time(status.scanned_at)}` : '等待首次扫描')}</small>
    </button>
    {visible && <Panel status={status} close={() => setVisible(false)} open={item => {
      if (item.role === 'file' && item.blob_id) window.open(blobUrl(item.blob_id), '_blank', 'noopener')
      else open(item)
    }} />}
  </>
}
