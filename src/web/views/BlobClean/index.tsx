import { useEffect, useState } from 'react'
import { itemID, type Item } from '../../../shared/item'
import { formatBlobId, isBlobId } from '../../../shared/blob-id'
import { GC_DAY, GC_PERIODS, type CleanupDays, type GcFilter, type GcHistory } from '../../../shared/blob-gc'
import { blobUrl, requestAction } from '../../api/action'
import { appAlert, appConfirm } from '../../components/WindowDialog'
import Button from '../../components/Button'
import MenuSelect from '../../components/Menu/MenuSelect'
import { deadline, refreshGc, selectedTotals, sizeText, taskStatusText, useBlobGc, type GcStatus, type GcPage, type GcReferences, type Selection } from '../Home/blob-gc'
import Copy from './Copy'
import {
  candidateLocation,
  candidateRowKey,
  candidateSizeNote,
  cleanConfirmMessage,
  formatTime,
  historySummary,
  PACK_CLEAN_NOTE,
  PACK_LIST_NOTE,
  packCheckErrorText,
  policyConfirmMessage,
  selectionSummary,
  shortId,
} from './presentation'
import VerifyPanel from './VerifyPanel'
import './index.scss'

const tabs = { unused: '无引用文件', issues: '异常文件', verify: '深度校验', refs: '引用查询', history: '清理记录' }
const sources: Record<string, string> = { attributes: '属性', document: '文档正文', thumbnail: '缩略图', original: '原文件' }
const purposes: Record<string, string> = { source: '原文件', thumbnail: '缩略图', derived: '派生图', missing: '缺失' }
const policies = [
  { value: null, label: '不定时清理', description: '手动扫描，由你手动清理' },
  ...GC_PERIODS.map(value => ({
    value,
    label: `${value} 天后清理`,
    description: `连续无引用满 ${value} 天，扫描时自动清理`,
  })),
]
const orderOptions = [
  { value: 'largest', label: '大文件优先' }, { value: 'smallest', label: '小文件优先' },
  { value: 'oldest', label: '无引用时间最长' }, { value: 'newest', label: '无引用时间最短' },
] as const
const registration = [{ value: 'all', label: '登记状态' }, { value: 'yes', label: '已登记' }, { value: 'no', label: '未登记' }] as const
const ages = [{ value: 0, label: '全部时长' }, ...GC_PERIODS.map(value => ({ value, label: `满 ${value} 天` }))]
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
    policyConfirmMessage(days),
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
    const confirmed = await appConfirm(cleanConfirmMessage(totals.count, totals.bytes),
      { title: '清理 Blob', confirmLabel: '确认清理', tone: 'danger' })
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
      <span>{data && `${data.total} 项 · ${unused ? '可回收' : '涉及'} ${sizeText(data.bytes)}`}</span>
    </div>
    {unused && <p className="gc-note">{PACK_LIST_NOTE}{PACK_CLEAN_NOTE}</p>}
    <div className="gc-table">
      {!data ? <p>{error ? '读取失败，请重试' : '正在读取…'}</p> : !data.rows.length ? <p>暂无匹配项</p> : (
        <table><thead><tr>
          {unused && <th><input type="checkbox" aria-label="全选所有匹配项" disabled={disabled}
            checked={selected.all && !selected.keys.size} onChange={event => setSelected({ all: event.target.checked, keys: new Map() })} /></th>}
          <th>Blob ID</th><th>位置</th><th>用途</th><th>大小</th><th>无引用起始时间</th><th>{unused ? '自动清理' : '异常'}</th>
        </tr></thead><tbody>
          {data.rows.map(row => {
            const location = candidateLocation(row)
            const size_note = candidateSizeNote(row)
            const blob_id = row.blob_id
            return <tr key={candidateRowKey(row)}>
              {unused && <td><input type="checkbox" disabled={disabled} aria-label={`选择 ${row.blob_id ?? row.pack_id ?? '项'} ${row.purpose} ${location.text}`}
                checked={selected.all !== selected.keys.has(row.key!)} onChange={() => toggle(row.key!, row.size)} /></td>}
              <td>{blob_id === null
                ? '—'
                : <><button className="gc-id" title={blob_id} onClick={() => inspect(blob_id)}>{shortId(blob_id)}</button>
                  <Copy id={blob_id} /></>}</td>
              <td><span className={location.pack ? 'gc-pack' : undefined} title={location.title ?? undefined}>{location.text}</span></td>
              <td>{purposes[row.purpose] ?? row.purpose}{unused && !row.registered && ' · 未登记'}</td>
              <td>{sizeText(row.size)}{size_note && <small>{size_note}</small>}</td>
              <td>{row.since === null ? '—' : <>{formatTime(row.since)}<small>{Math.max(0, Math.floor((Date.now() - row.since) / GC_DAY))} 天</small></>}</td>
              <td>{unused && row.since !== null ? deadline(row.since, status.policy, Date.now()) : row.issue}</td>
            </tr>
          })}
        </tbody></table>
      )}
    </div>
    <footer className="gc-tools">
      <Pager page={page} change={setPage} total={data?.total ?? 0} />
      {unused && totals && <>
        <span>{selectionSummary(totals.count, totals.bytes)}</span>
        <Button className="gc-danger" color-theme="danger" showShadow={false} disabled={disabled || totals.count <= 0} onClick={clean}>清理选中项</Button>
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
      <Button type="submit" color-theme="primary" showShadow={false}>查询引用</Button>
    </form>
    {error && <p role="alert">{error}</p>}
    {data && <>
      <div className="gc-info"><code>{data.blob_id}</code> <Copy id={data.blob_id} />
        <p>{data.mime ?? '未登记'} · {sizeText(data.size ?? 0)} · {data.locations.join('、') || '扫描中未找到文件'} · {data.total} 处引用</p>
      </div>
      <div className="gc-table">{data.rows.map(row => (
        <button className="gc-link" key={`${row.id}-${row.source}`} onClick={async () => {
          try {
            const item = await requestAction('getItem', { item_id: itemID(row.id) })
            if (item.role === 'file' && item.blob_id) window.open(blobUrl(item.blob_id), '_blank', 'noopener')
            else open(item)
          } catch { await appAlert('打开引用项目失败') }
        }}><span>#{row.id}　{row.title}</span><span>{sources[row.source]}　›</span></button>
      ))}</div>
      <Pager page={query.page} total={data.total} change={page => setQuery({ ...query, page })} />
    </>}
  </>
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
      {rows.map(job => <p key={job.id}>{formatTime(job.started_at)}　{historySummary(job)}</p>)}
    </div>
    <Pager page={page} total={total} change={setPage} />
  </>
}


function Panel({ status, open }: Open & { status: GcStatus }) {
  const [tab, setTab] = useState<Tab>('unused')
  const [lookup, setLookup] = useState('')
  const revision = `${status.scan}:${status.latest?.finished_at}`
  const inspect = (id: string) => { setLookup(id); setTab('refs') }
  return <>
    <div className="gc-tools">自动清理
      <MenuSelect label="自动清理" options={policies} value={status.policy.auto_cleanup_days}
        disabled={!status.configurable} onChange={changePolicy} menuClass="gc-policy-menu" />
      <Button color-theme="primary" showShadow={false}
        disabled={!!status.task} onClick={() => run(() => requestAction('scanBlobGc'))}>重新扫描</Button>
      <Button color-theme="normal" showShadow={false}
        disabled={!!status.task} onClick={() => run(() => requestAction('rebuildBlobReferences'))}>重建引用索引</Button>
      <Button color-theme="normal" showShadow={false}
        disabled={!!status.task} title="完整读取含存活记录的 Pack 文件与旧独立文件（含缺失检查）；只读校验，不修复也不删除"
        onClick={() => run(() => requestAction('verifyBlobPacks'))}>深度校验</Button>
      <span aria-live="polite">{status.task ? taskStatusText(status.task, status.progress) : status.scanned_at ? `上次扫描 ${formatTime(status.scanned_at)}` : '等待首次扫描'}</span>
    </div>
    {status.error && <p role="alert">{status.error}</p>}
    {tab !== 'verify' && status.pack_check.error && <p role="alert">{packCheckErrorText(status.pack_check.error)}</p>}
    {status.latest && <div className="gc-note">{historySummary(status.latest)}</div>}
    <nav className="gc-tools">{(Object.keys(tabs) as Tab[]).map(key => (
      <button key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>
        {tabs[key]} {key === 'unused' ? status.unused : key === 'issues' ? status.issues : key === 'verify' && status.pack_check.checked_at !== null ? status.pack_check.issues : ''}
      </button>
    ))}</nav>
    {tab === 'history' ? <History key={revision} /> : tab === 'refs'
      ? <References initial={lookup} open={open} />
      : tab === 'verify'
        ? <VerifyPanel check={status.pack_check} inspect={inspect} />
        : <Files key={`${revision}:${tab}`} status={status} tab={tab} inspect={inspect} />}
  </>
}

export default function BlobCleanView({ onOpenReference }: { onOpenReference(item: Item): void }) {
  const status = useBlobGc()
  return <main className="blob-clean-view">
    <div className="blob-clean-shell">
      <header className="blob-clean-header"><h1>Blob 存储管理</h1></header>
      {status === null
        ? <p role="status">正在读取 Blob 存储状态…</p>
        : <Panel status={status} open={onOpenReference} />}
    </div>
  </main>
}
