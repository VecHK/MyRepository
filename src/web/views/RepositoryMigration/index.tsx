import { useEffect, useState, type ReactNode } from 'react'
import SegmentLCDProgress from 'web/components/SegmentLCDProgress'
import TabularNumber from 'web/components/TabularNumber'
import { TicksSlider } from 'web/components/TicksSlider/TicksSlider'
import type { ItemID } from '../../../server/core/Item'
import {
  build_migration_plan,
  DEFAULT_V3_MIGRATION_FILE_CONCURRENCY,
  DEFAULT_V3_MIGRATION_ITEM_BATCH_SIZE,
  execute_v2_to_v3_migration,
  MIGRATING_TAG_NAME,
  normalize_extra_migration_tags,
  V3_MIGRATION_FILE_CONCURRENCY_TICKS,
  V3_MIGRATION_ITEM_BATCH_SIZES,
  type CompleteMigrationReport,
  type MigrationPlan,
  type MigrationProgress,
} from './migration'
import {
  browser_migration_tag_storage,
  read_saved_migration_tags,
  save_migration_tags,
} from './migration-tags'
import MigrationTagEditor from './MigrationTagEditor'
import { migration_progress_percent } from './progress'
import { create_v2_migration_source } from './v2-source'
import { normalize_v3_repository_url, V3MigrationClient } from './v3-client'
import './index.scss'

const V3_REPOSITORY_URL_KEY = 'v2-legacy.v3-repository-url'
const V3_MIGRATION_SLIDER_TRACK_WIDTH_PX = 220
const V3_MIGRATION_PROGRESS_HEIGHT_PX = 40
const V3_MIGRATION_PROGRESS_FRAME_THICKNESS_PX = 8
const V3_MIGRATION_PROGRESS_SCREEN_PADDING_PX = 5

function initial_v3_url(): string {
  try {
    const stored = window.localStorage.getItem(V3_REPOSITORY_URL_KEY)
    if (stored !== null && stored.trim() !== '') return stored
  } catch {
    // localStorage is optional.
  }
  const configured = import.meta.env.VITE_V3_REPOSITORY_URL
  return typeof configured === 'string' ? configured : ''
}

function remember_v3_url(url: string) {
  try { window.localStorage.setItem(V3_REPOSITORY_URL_KEY, url) } catch { /* optional */ }
}

function initial_extra_migration_tags(): string[] {
  return read_saved_migration_tags(browser_migration_tag_storage())
}

function error_message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function progress_counter(done: number, total: number): ReactNode {
  return (
    <>
      <TabularNumber value={done} />
      {' / '}
      <TabularNumber value={total} />
    </>
  )
}

function progress_status_content(progress: MigrationProgress): ReactNode {
  if (progress.phase === 'verify') return '正在验证 v3 repository API…'
  if (progress.phase === 'tags') {
    return (
      <>
        {progress.stage === 'source' ? '正在读取 v2 标签 ' : '正在准备 v3 标签 '}
        {progress_counter(progress.done, progress.total)}…
      </>
    )
  }
  if (progress.phase === 'source_marking') {
    return (
      <>
        正在为 v2 原 Item 添加迁移标签{' '}
        {progress_counter(progress.done, progress.total)}（不修改 update_date）…
      </>
    )
  }
  if (progress.phase === 'cleanup') {
    return (
      <>
        正在从 v3 Item 移除 {MIGRATING_TAG_NAME} 标签{' '}
        {progress_counter(progress.done, progress.total)}（不修改 update_date）…
      </>
    )
  }
  return (
    <>
      正在迁移 Item{' '}
      {progress_counter(progress.done, progress.total)}：{progress.title}
    </>
  )
}

export default function V3MigrationDialog({ root_ids, onClose }: {
  root_ids: ItemID[]
  onClose(): void
}) {
  const [url, setUrl] = useState(initial_v3_url)
  const [url_error, setUrlError] = useState('')
  const [plan, setPlan] = useState<MigrationPlan | null>(null)
  const [plan_error, setPlanError] = useState('')
  const [running, setRunning] = useState(false)
  const [file_concurrency, set_file_concurrency] = useState<number>(DEFAULT_V3_MIGRATION_FILE_CONCURRENCY)
  const [item_batch_size, set_item_batch_size] = useState<number>(DEFAULT_V3_MIGRATION_ITEM_BATCH_SIZE)
  const [progress, setProgress] = useState<MigrationProgress | null>(null)
  const [report, setReport] = useState<CompleteMigrationReport | null>(null)
  const [error, setError] = useState('')
  const [extra_tags, setExtraTags] = useState<string[]>(initial_extra_migration_tags)

  useEffect(() => {
    save_migration_tags(browser_migration_tag_storage(), extra_tags)
  }, [extra_tags])

  useEffect(() => {
    let active = true
    setPlan(null)
    setPlanError('')
    build_migration_plan(root_ids, create_v2_migration_source()).then(result => {
      if (active) setPlan(result)
    }).catch(plan_error => {
      if (active) setPlanError(error_message(plan_error))
    })
    return () => { active = false }
  }, [root_ids])

  async function start() {
    if (plan === null || running) return
    let extra_tag_names: string[]
    try {
      extra_tag_names = normalize_extra_migration_tags(extra_tags)
    } catch (tag_error) {
      setError(error_message(tag_error))
      return
    }
    let base_url: string
    try {
      base_url = normalize_v3_repository_url(url)
    } catch (url_error) {
      setUrlError(error_message(url_error))
      return
    }
    setUrlError('')
    setError('')
    setReport(null)
    setProgress(null)
    setRunning(true)
    try {
      const target = new V3MigrationClient(base_url)
      let remembered = false
      const result = await execute_v2_to_v3_migration(
        plan,
        create_v2_migration_source(),
        target,
        next_progress => {
          if (next_progress.phase === 'verify' && !remembered) {
            remember_v3_url(base_url)
            setUrl(base_url)
            remembered = true
          }
          setProgress(next_progress)
        },
        { file_concurrency, item_batch_size, extra_tag_names },
      )
      setReport(result)
    } catch (migration_error) {
      setError(error_message(migration_error))
    } finally {
      setRunning(false)
    }
  }

  const can_start = plan !== null && !running && report === null
  const progress_percent = report !== null
    ? 100
    : migration_progress_percent(progress)
  let status_content: ReactNode = '等待开始'
  if (error !== '') {
    status_content = '迁移已中止'
  } else if (report !== null) {
    status_content = '迁移完成'
  } else if (running) {
    status_content = progress === null ? '准备中…' : progress_status_content(progress)
  } else if (plan_error !== '') {
    status_content = '迁移计划不可用'
  } else if (plan === null) {
    status_content = '正在读取选中的 v2 项目及子项…'
  }

  return (
    <div className="v3-migration-overlay" role="presentation">
      <section className="v3-migration-dialog" role="dialog" aria-modal="true" aria-labelledby="v3-migration-title">
        <header className="v3-migration-header">
          <h2 id="v3-migration-title">批量迁移至 v3 repository</h2>
          <button type="button" aria-label="关闭迁移窗口" disabled={running} onClick={onClose}>×</button>
        </header>

        <p className="v3-migration-hint">
          将选中项目及其全部子项通过 API 创建到 v3。迁移 title、attributes（移除 book_texture）、源文件（保存为 blob）、tags 名称，以及 release_date、create_date、update_date 三个时间；不保留旧 ID 与旧封面。三个时间通过 addItemWithDates 原值写入；新 v3 Item 从创建时就带 v3_migrated、本次额外迁移标签（如有）和临时标签 {MIGRATING_TAG_NAME}，v2 原 Item 在数据创建成功后于锁内使用 updateInLock 添加 v3_migrated 与本次额外迁移标签（不修改 update_date），随后用 removeItemTagsWithoutUpdateDate 从本轮新建的 v3 Item 移除 {MIGRATING_TAG_NAME}（不修改 update_date）；v2 原 Item 不加 {MIGRATING_TAG_NAME}，v3 侧创建与收尾均不锁定仓库。对带 media/gallery 标签且不带 source/hitomi 标签的父项，写入目标前会按子项标题自然排序直接子项，并保留全部子项（包括以 . 开头的项）；源仓库的 original 顺序不变。对自身有非空直接子项且同时带 media/gallery、status/Viewed 标签的 Item，会将源 update_date 的 Unix 毫秒值写入目标 attributes.viewed_at（覆盖源 attributes 已有的同名值）；该判断不检查 source/hitomi。全部待迁移 Item 的日期都会先校验，任一无效时迁移会在写入任何目标数据前报错停止。本次额外迁移标签可选多个；标签名会先校验，v3_migrated 与 sys/ 保留前缀不能使用，开始迁移前不会在仓库中创建标签。
        </p>

        <div className="v3-migration-settings">
          <label className="v3-migration-url">
            <span>v3 repository API 地址</span>
            <input
              type="url"
              value={url}
              disabled={running || report !== null}
              placeholder="例如 http://localhost:45000"
              onChange={event => setUrl(event.target.value)}
            />
          </label>
          <p className="v3-migration-note">地址会保存在本浏览器。目标需支持 removeItemTagsWithoutUpdateDate；开始前会调用 getBlobGcStatus 验证对方是 v3 API。</p>
          {url_error !== '' && <p className="v3-migration-error" role="alert">{url_error}</p>}

          <MigrationTagEditor
            tags={extra_tags}
            onChange={setExtraTags}
            disabled={running || report !== null}
          />

          <label className="v3-migration-concurrency">
            <span>文件批次大小：</span>
            <TicksSlider
              ticks={V3_MIGRATION_ITEM_BATCH_SIZES}
              value={item_batch_size}
              onChange={set_item_batch_size}
              disabled={running || report !== null}
              ariaLabel="文件批次大小"
              trackWidth={V3_MIGRATION_SLIDER_TRACK_WIDTH_PX}
            />
          </label>
          <p className="v3-migration-note">
            每批可选 8、16、24、32、64 条，默认 8 条；批次越大，单批并发和失败时的影响范围也越大。迁移期间不可修改。
          </p>

          <label className="v3-migration-concurrency">
            <span>文件叶子并发：</span>
            <TicksSlider
              ticks={V3_MIGRATION_FILE_CONCURRENCY_TICKS}
              value={file_concurrency}
              onChange={set_file_concurrency}
              disabled={running || report !== null}
              ariaLabel="文件叶子并发"
              trackWidth={V3_MIGRATION_SLIDER_TRACK_WIDTH_PX}
            />
          </label>
          <p className="v3-migration-note">
            默认 3。直读模式下最多同时运行这么多条 fileid2path → FileID2Blob → addItemWithDatesBatching 流水线，各流水线并行推进；任一路径或导入失败后停止派发新流水线，并使整次迁移失败，已经在途的请求会收尾。旧上传兼容模式下，此值控制同时上传的文件叶子数。其余 Item 等文件叶子全部完成后按顺序创建。迁移期间不可修改。
          </p>
        </div>

        {error !== '' && (
          <>
            <p className="v3-migration-error" role="alert">{error}</p>
            <p className="v3-migration-note">
              如果迁移在中途失败，已写入目标库的本轮 Item 会保留 v3_migrated、本次额外迁移标签（如有）与 {MIGRATING_TAG_NAME}，不会自动清理；请先在目标库按 {MIGRATING_TAG_NAME} 或本次额外迁移标签筛选并处理，再决定是否重试。
            </p>
          </>
        )}

        {plan_error !== '' && <p className="v3-migration-error" role="alert">{plan_error}</p>}

        {report === null && plan_error === '' && plan !== null && (
          <p className="v3-migration-summary">
            将迁移 {plan.root_ids.length} 个选中根，共 {plan.nodes.length} 个 Item（含全部子项），{plan.tag_ids.length} 个标签。
            {extra_tags.length > 0 && (
              <> 本次额外迁移标签：{extra_tags.join('、')}。</>
            )}
          </p>
        )}

        {report !== null && (
          <div className="v3-migration-report" role="status">
            <strong>迁移报告</strong>
            <p>已创建 {report.item_count} 个 Item（{report.root_count} 个根子树），上传 {report.uploaded_count} 个文件，处理 {report.tag_count} 个标签。</p>
            <p>v3 中的 {report.tagged_count} 个新 Item 在创建时就已带 v3_migrated 标签；v2 中为 {report.source_tagged_count} 个原 Item 在锁内使用 updateInLock 添加了同名标签，未修改 update_date。</p>
            {report.extra_tag_names.length > 0 && (
              <p>
                本次额外迁移标签「{report.extra_tag_names.join('、')}」已写入 v3 的 {report.tagged_count} 个新 Item；v2 的 {report.source_tagged_count} 个原 Item 也在锁内一并添加，未修改其 update_date。
              </p>
            )}
            {report.migrating_cleanup_warning === undefined
              ? <p>已使用 removeItemTagsWithoutUpdateDate 从本轮新建的 v3 Item 移除 {MIGRATING_TAG_NAME} 标签（不修改 update_date）；v2 未使用该标签。</p>
              : (
                <p className="v3-migration-warning" role="alert">
                  {report.migrating_cleanup_warning}
                </p>
              )}
            <p>新的 Item ID 与旧 v2 ID 不同；attributes 中原有的旧 ItemID / TagID 引用按原样保留，不会改写。</p>
          </div>
        )}

        <footer className="v3-migration-actions">
          <div
            className="v3-migration-actions-progress"
            role="progressbar"
            aria-label="迁移进度"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress_percent}
          >
            <SegmentLCDProgress
              progress={progress_percent}
              height={V3_MIGRATION_PROGRESS_HEIGHT_PX}
              showFrame
              frameThickness={V3_MIGRATION_PROGRESS_FRAME_THICKNESS_PX}
              screenPadding={V3_MIGRATION_PROGRESS_SCREEN_PADDING_PX}
            />
          </div>
          <p className="v3-migration-progress-status" aria-live="polite">{status_content}</p>
          {!running && (
            <div className="v3-migration-actions-buttons">
              <button type="button" onClick={onClose}>关闭</button>
              {report === null && (
                <button type="button" className="v3-migration-start" disabled={!can_start} onClick={() => { void start() }}>
                  开始迁移
                </button>
              )}
            </div>
          )}
        </footer>
      </section>
    </div>
  )
}
