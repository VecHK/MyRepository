import type { ContentItemView } from '../../../shared/item'
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { PaneContext } from '../../workspace/useWorkspace'
import { changes } from '../../api/item-store'

import { parseRawItems } from '../../../shared/item'
import { item_tag_ids } from '../../../shared/item'
import type { Item, ItemID, Item_raw } from '../../../shared/item'
import type { Tag } from '../../../shared/tag'
import { requestAction } from 'web/api/action'
import { appAlert, appConfirm } from 'web/components/WindowDialog'
import Button from '../../components/Button'
import TabularNumber from 'web/components/TabularNumber'
import { LedIndicator } from 'web/components/LedIndicator/LedIndicator'
import SegmentLCDProgress from 'web/components/SegmentLCDProgress'
import { TicksSlider } from 'web/components/TicksSlider/TicksSlider'

import type { LibraryViewId } from '../Library/display'
import { ListingBar } from '../ListingBar'
import useFilterOption from '../ListingBar/useFilterOption'
import BulkTransformPreview, {
  BulkTransformPreviewHead,
} from './BulkTransformPreview'
import BulkTransformTagSidebar from './BulkTransformTagSidebar'
import { build_bulk_transform_filter_groups } from './bulk-transform-filters'
import {
  BulkStepRow,
  error_message,
  get_step_drafts_error,
  to_complete_steps,
  type BulkStepDraft,
} from './BulkStepEditor'
import {
  BULK_TRANSFORM_CONCURRENCY_TICKS,
  BULK_TRANSFORM_RELOCK_DELAY_MS,
  BULK_TRANSFORM_UNLOCK_EVERY,
  describe_bulk_step,
  get_bulk_transform_status_label,
  run_bulk_transform_ids,
  steps_are_tag_only,
  validate_bulk_steps,
  type BulkItemPatch,
  type BulkTransformProgress,
  type BulkTransformResult,
} from './bulk-transform'
import {
  BULK_TRANSFORM_PREVIEW_LIMIT,
  scan_bulk_transform_ids,
  scan_bulk_transform_planned_ids,
} from './bulk-transform-scan'
import { describePack, processPack, scanPackMetadata, type PackProgress } from './bulk-pack'
import './index.scss'

const FILTER_SCAN_DEBOUNCE_MS = 250
const INITIAL_STEP_ID = 2
const BULK_TRANSFORM_LED_PULSE_HOLD_MS = 300
const BULK_TRANSFORM_LED_DECAY_DURATION_MS = 1500
const BULK_TRANSFORM_LED_DECAY_FACTOR = 0.9
const BULK_TRANSFORM_SLIDER_TRACK_WIDTH_PX = 220
const BULK_TRANSFORM_PROGRESS_MAX = 100
const BULK_TRANSFORM_PROGRESS_HEIGHT_PX = 26
const MS_PER_SECOND = 1000

export default function BulkTransformView({
  quick_tags,
}: {
  quick_tags: Tag[]
}) {
  const {
    filter_option_nodes,
    add_filter_node,
    server_filter_groups,
  } = useFilterOption({
    init_value_table: {},
    init_client_filter_rules: [],
  })

  const candidate_filter_groups = useMemo(() => (
    build_bulk_transform_filter_groups(server_filter_groups)
  ), [server_filter_groups])
  const has_filter = server_filter_groups.some(group => group.rules.length > 0)
  const [steps, set_steps] = useState<BulkStepDraft[]>(() => [{ id: 1, kind: null }])
  const [pack_enabled, set_pack_enabled] = useState<boolean | null>(null)
  useEffect(() => {
    let active = true
    void requestAction('getPreferences').then(settings => {
      if (active) set_pack_enabled(settings.blob_pack_purposes.length > 0)
    }).catch(error => console.error('读取 Pack 用途失败', error))
    return () => { active = false }
  }, [])
  const has_pack = steps.at(-1)?.kind === 'migrate_to_pack'
  const pack_only = has_pack && steps.length === 1
  const [pack_plan, set_pack_plan] = useState<string | null>(null)
  const [pack_preview, set_pack_preview] = useState<PackProgress | null>(null)
  const [pack_progress, set_pack_progress] = useState<PackProgress | null>(null)
  const [pack_retry, set_pack_retry] = useState<BulkTransformResult | null>(null)
  const [packing, set_packing] = useState(false)
  const [paused, set_paused] = useState(false)
  const pause_ref = useRef(false)
  const resume_ref = useRef<(() => void) | null>(null)

  const [match_count, set_match_count] = useState(0)
  const [matches_loading, setMatches_loading] = useState(false)
  const [matches_error, setMatches_error] = useState<string | null>(null)
  const matched_ids_ref = useRef<readonly ItemID[]>([])
  const [first_fetched_ids, set_first_fetched_ids] = useState<ItemID[]>([])
  const [planned_count, set_planned_count] = useState<number | null>(null)
  const [plan_loading, set_plan_loading] = useState(false)
  const [plan_error, set_plan_error] = useState<string | null>(null)
  const planned_ids_ref = useRef<ItemID[]>([])
  const [reload_key, setReload_key] = useState(0)
  const [preview_items, set_preview_items] = useState<Item[]>([])
  const [preview_selected_ids, set_preview_selected_ids] = useState<ItemID[]>([])
  const [preview_view_id, set_preview_view_id] = useState<LibraryViewId>('list')
  // Gallery CoverFlow loads children through getItems, generating missing covers.
  const active_preview = pack_only && preview_view_id === 'coverflow' ? 'list' : preview_view_id
  const [preview_multi_select, set_preview_multi_select] = useState(false)

  useEffect(() => {
    let cancelled = false
    let plan: string | undefined
    set_pack_plan(null)
    set_pack_retry(null)
    const release = () => {
      if (plan) void requestAction('releaseBulkPack', { plan }).catch(() => undefined)
    }

    if (!has_filter) {
      set_match_count(0)
      setMatches_loading(false)
      setMatches_error(null)
      matched_ids_ref.current = []
      set_first_fetched_ids([])
      set_preview_items([])
      return
    }

    set_match_count(0)
    setMatches_loading(true)
    setMatches_error(null)
    matched_ids_ref.current = []
    set_first_fetched_ids([])
    set_preview_items([])
    let has_first_page = false
    const timer = window.setTimeout(() => {
      const matches = has_pack ? requestAction('prepareBulkPack', { filter_groups: candidate_filter_groups })
        .then(snapshot => {
          plan = snapshot.plan
          if (cancelled) release()
          else {
            set_pack_plan(plan)
            set_first_fetched_ids(snapshot.preview_ids)
          }
          return snapshot.matched_items
        }) : scan_bulk_transform_ids({
        filter_groups: candidate_filter_groups,
        is_cancelled: () => cancelled,
        on_page: (page_ids, matched_ids) => {
          if (cancelled) {
            return
          }
          matched_ids_ref.current = matched_ids
          set_match_count(matched_ids.length)
          if (!has_first_page) {
            has_first_page = true
            set_first_fetched_ids([...page_ids])
          }
        },
      }).then(ids => ids.length)
      void matches.then(count => {
        if (cancelled) {
          return
        }
        set_match_count(count)
        setMatches_loading(false)
      }).catch(error => {
        if (cancelled) {
          return
        }
        console.error('加载批量转换匹配项失败', error)
        setMatches_error(error_message(error))
        setMatches_loading(false)
      })
    }, FILTER_SCAN_DEBOUNCE_MS)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
      release()
    }
  }, [candidate_filter_groups, has_filter, has_pack, reload_key])

  const preview_ids = useMemo(() => (
    first_fetched_ids.slice(0, BULK_TRANSFORM_PREVIEW_LIMIT)
  ), [first_fetched_ids])

  useEffect(() => {
    let cancelled = false
    if (preview_ids.length === 0) {
      set_preview_items([])
      return
    }
    void requestAction('getBulkPreviewItems', preview_ids)
      .then(items => {
        if (cancelled) {
          return
        }
        set_preview_items(items)
      })
      .catch(error => {
        if (cancelled) {
          return
        }
        console.error('加载批量转换预览项失败', error)
      })
    return () => {
      cancelled = true
    }
  }, [preview_ids])

  useEffect(() => {
    const valid_ids = new Set(preview_items.map(item => item.id))
    set_preview_selected_ids(current => {
      const next = current.filter(item_id => valid_ids.has(item_id))
      return next.length === current.length ? current : next
    })
  }, [preview_items])

  const preview_selected_items = useMemo(() => {
    const selected_id_set = new Set(preview_selected_ids)
    return preview_items.filter(item => selected_id_set.has(item.id))
  }, [preview_items, preview_selected_ids])

  const next_step_id_ref = useRef(INITIAL_STEP_ID)
  const [running, set_running] = useState(false)
  const busy = useContext(PaneContext)?.busy
  useLayoutEffect(() => {
    if (!running) return
    busy?.('批量转换正在执行，请先停止任务并等待解锁。')
    return () => busy?.(null)
  }, [running, busy])
  useEffect(() => changes.subscribe((next, previous) => {
    if (!running && next.items !== previous.items) setReload_key(key => key + 1)
  }), [running])
  const [stop_requested, set_stop_requested] = useState(false)
  const stop_ref = useRef(false)
  const [progress, set_progress] = useState<BulkTransformProgress | null>(null)
  const [result, set_result] = useState<BulkTransformResult | null>(null)
  const [run_error, set_run_error] = useState<string | null>(null)
  const [concurrency, set_concurrency] = useState<number>(1)
  const [flash_seq, set_flash_seq] = useState(0)
  const last_success_update_ref = useRef(0)

  useEffect(() => {
    set_result(null)
    set_run_error(null)
  }, [candidate_filter_groups])

  const steps_error = get_step_drafts_error(steps)
  const complete_steps = useMemo(() => (
    steps_error === null ? to_complete_steps(steps) : null
  ), [steps, steps_error])
  const metadata_steps = useMemo(() => (
    complete_steps?.filter(step => step.kind !== 'migrate_to_pack') ?? []
  ), [complete_steps])
  const final_steps_error = complete_steps === null
    ? steps_error
    : validate_bulk_steps(complete_steps)

  useEffect(() => {
    let cancelled = false
    planned_ids_ref.current = []
    set_pack_preview(null)

    if (!has_filter || complete_steps === null || (has_pack && !pack_plan)) {
      set_planned_count(null)
      set_plan_loading(false)
      set_plan_error(null)
      return
    }
    if (matches_loading || matches_error !== null) {
      set_planned_count(null)
      set_plan_loading(false)
      set_plan_error(null)
      return
    }

    set_planned_count(0)
    set_plan_loading(true)
    set_plan_error(null)
    const timer = window.setTimeout(() => {
      const on_progress = (count: number) => { if (!cancelled) set_planned_count(count) }
      const scan = pack_plan
        ? scanPackMetadata(pack_plan, metadata_steps, () => cancelled, on_progress)
        : steps_are_tag_only(complete_steps)
        ? scan_bulk_transform_ids({
            filter_groups: candidate_filter_groups,
            steps: complete_steps,
            is_cancelled: () => cancelled,
            on_progress,
          })
        : scan_bulk_transform_planned_ids({
            ids: matched_ids_ref.current,
            steps: complete_steps,
            is_cancelled: () => cancelled,
            on_progress,
          })
      void scan.then(async ids => {
        if (pack_plan && !cancelled) {
          await processPack({ plan: pack_plan, migrate: false, cancelled: () => cancelled, progress: set_pack_preview })
        }
        if (cancelled) {
          return
        }
        planned_ids_ref.current = ids
        set_planned_count(ids.length)
        set_plan_loading(false)
      }).catch(error => {
        if (cancelled) {
          return
        }
        console.error('计算批量转换将修改数量失败', error)
        set_plan_error(error_message(error))
        set_plan_loading(false)
      })
    }, FILTER_SCAN_DEBOUNCE_MS)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [
    candidate_filter_groups,
    complete_steps,
    metadata_steps,
    has_pack,
    pack_plan,
    has_filter,
    reload_key,
    matches_error,
    matches_loading,
  ])

  const can_run = (
    !running
    && !matches_loading
    && !plan_loading
    && has_filter
    && match_count > 0
    && final_steps_error === null
    && matches_error === null
    && plan_error === null
    && planned_count !== null
    && (!has_pack || (pack_plan !== null && pack_preview !== null))
    && (planned_count > 0 || (pack_preview?.locations ?? 0) > 0)
  )

  useEffect(() => {
    if (!running) {
      return
    }
    const on_before_unload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    const sidebar = document.querySelector<HTMLElement>('.sidebar-view')
    sidebar?.setAttribute('inert', '')
    window.addEventListener('beforeunload', on_before_unload)
    return () => {
      window.removeEventListener('beforeunload', on_before_unload)
      sidebar?.removeAttribute('inert')
    }
  }, [running])

  function add_step() {
    clear_outcome()
    const id = next_step_id_ref.current
    next_step_id_ref.current += 1
    set_steps(current => {
      const next = [...current]
      next.splice(has_pack ? current.length - 1 : current.length, 0, { id, kind: null })
      return next
    })
  }

  function change_step(next_step: BulkStepDraft) {
    clear_outcome()
    set_steps(current => current.map(step => (
      step.id === next_step.id ? next_step : step
    )))
  }

  function move_step(index: number, offset: -1 | 1) {
    clear_outcome()
    set_steps(current => {
      const target = index + offset
      if (target < 0 || target >= current.length) {
        return current
      }
      const next = [...current]
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }

  function remove_step(index: number) {
    clear_outcome()
    set_steps(current => current.filter((_, current_index) => current_index !== index))
  }

  function clear_outcome() {
    if (pack_retry) setReload_key(key => key + 1)
    set_pack_retry(null)
    set_result(null)
    set_run_error(null)
  }

  async function request_bulk_action(
    action: 'lock' | 'unlock' | 'updateInLock',
    payload?: { id: Item['id']; data: BulkItemPatch },
  ) {
    if (action === 'lock') {
      await requestAction('lock')
      return
    }
    if (action === 'unlock') {
      await requestAction('unlock')
      return
    }
    await requestAction('updateInLock', payload as Parameters<typeof requestAction<'updateInLock'>>[1])
  }

  function handle_bulk_progress(next_progress: BulkTransformProgress) {
    set_progress(next_progress)
    if (next_progress.updated > last_success_update_ref.current) {
      const success_count = next_progress.updated - last_success_update_ref.current
      last_success_update_ref.current = next_progress.updated
      set_flash_seq(current => current + success_count)
    }
  }

  async function execute(resume?: BulkTransformResult) {
    if (!can_run || complete_steps === null || planned_count === null) {
      return
    }
    const ids = planned_ids_ref.current
    if (ids.length !== planned_count) {
      return
    }
    const step_summary = complete_steps.map((step, index) => (
      `${index + 1}. ${describe_bulk_step(step)}`
    )).join('\n')
    const pack_summary = pack_preview ? `当前引用预计迁移 ${describePack(pack_preview)}。\n` +
      '分批迁移，完成后移除对应独立文件；停止不会撤销已完成的迁移。\n' +
      (pack_only ? '不修改 Item 或时间戳。\n' : '先修改 Item，再按最终引用迁移，实际数量可能变化。\n') : ''
    const metadata_summary = pack_only ? '' :
      `执行并发数：${concurrency}\n` +
      '使用 updateInLock 修改，不会刷新这些 item 的 update_date。\n' +
      `每执行 ${BULK_TRANSFORM_UNLOCK_EVERY} 次会解锁，等待 ` +
      `${BULK_TRANSFORM_RELOCK_DELAY_MS / MS_PER_SECOND} 秒后重新锁定。\n\n`
    const confirmation =
      `筛选器匹配 ${match_count} 个 item，将修改其中 ${planned_count} 个。\n\n` +
      `${step_summary}\n\n${pack_summary}${metadata_summary}` +
      '建议先备份存储库并停止其它写入操作。是否继续？'
    const confirmed = await appConfirm(
      resume ? '继续原匹配项的 Pack 迁移，不重复执行 Item 修改。是否继续？' : confirmation,
      {
        title: '确认批量转换',
        confirmLabel: '继续执行',
      },
    )
    if (!confirmed || ids !== planned_ids_ref.current) {
      return
    }

    stop_ref.current = false
    last_success_update_ref.current = 0
    set_stop_requested(false)
    set_result(null)
    set_run_error(null)
    set_progress(null)
    if (!resume) set_pack_progress(null)
    set_running(true)

    let retry: BulkTransformResult | null = null
    try {
      const run_result = resume ?? await run_bulk_transform_ids({
        ids,
        total: match_count,
        steps: metadata_steps,
        load_items: async chunk_ids => (
          await requestAction('getItems', [...chunk_ids])
        ),
        request: request_bulk_action,
        wait: ms => new Promise(resolve => window.setTimeout(resolve, ms)),
        should_stop: () => stop_ref.current,
        on_progress: handle_bulk_progress,
        unlock_every: BULK_TRANSFORM_UNLOCK_EVERY,
        relock_delay_ms: BULK_TRANSFORM_RELOCK_DELAY_MS,
        concurrency,
      })
      if (pack_plan && !stop_ref.current) {
        retry = run_result
        set_packing(true)
        const checkpoint = await processPack({
          plan: pack_plan, migrate: true, cancelled: () => stop_ref.current,
          resume: resume ? pack_progress : null,
          waitIfPaused: async () => {
            if (pause_ref.current) await new Promise<void>(resolve => { resume_ref.current = resolve })
          },
          progress: current => {
            set_pack_progress(current)
            set_flash_seq(seq => seq + 1)
          },
        })
        if (checkpoint?.next === null) retry = null
      }
      set_result({ ...run_result, stopped: stop_ref.current })
    } catch (error) {
      console.error('批量转换失败', error)
      set_run_error(error_message(error))
    } finally {
      set_packing(false)
      set_pause(false)
      set_running(false)
      set_progress(null)
      set_stop_requested(false)
      // A stopped or failed Pack pass must retain its original roots, even
      // when a metadata step removed the very tag used by the filter.
      set_pack_retry(retry)
      if (!retry) setReload_key(key => key + 1)
    }
  }

  function request_stop() {
    stop_ref.current = true
    set_pause(false)
    set_stop_requested(true)
  }

  function set_pause(value: boolean) {
    pause_ref.current = value
    set_paused(value)
    if (!value) {
      resume_ref.current?.()
      resume_ref.current = null
    }
  }

  function preview_select_only(item_id: ItemID) {
    set_preview_selected_ids([item_id])
  }

  function preview_toggle_select(item_id: ItemID) {
    set_preview_selected_ids(current => (
      current.includes(item_id)
        ? current.filter(current_id => current_id !== item_id)
        : [...current, item_id]
    ))
  }

  function preview_select_many(item_ids: ItemID[]) {
    if (item_ids.length > 1) {
      set_preview_multi_select(true)
    }
    set_preview_selected_ids(item_ids)
  }

  function preview_select_all() {
    set_preview_selected_ids(preview_items.map(item => item.id))
  }

  function toggle_preview_multi_select() {
    if (preview_multi_select) {
      set_preview_selected_ids([])
    }
    set_preview_multi_select(value => !value)
  }

  async function update_preview_items(
    new_items: Pick<ContentItemView, 'id' | 'tags'>[],
  ): Promise<boolean> {
    clear_outcome()
    const will_update_ids = new_items.map(item => item.id)
    const will_update_id_set = new Set(will_update_ids)
    try {
      for (const item of new_items) {
        const tags = [...new Set(item_tag_ids(item))]
        await requestAction('updateItem', {
          id: item.id,
          data: { tags },
        })
      }

      const filtered_items = parseRawItems(
        await requestAction('filterList', {
          ids: will_update_ids,
          filter_groups: candidate_filter_groups,
        }) as unknown as Item_raw[],
      )
      const filtered_item_by_id = new Map(
        filtered_items.map(item => [item.id, item]),
      )

      set_preview_items(current => current.flatMap(item => {
        if (!will_update_id_set.has(item.id)) {
          return [item]
        }
        const filtered_item = filtered_item_by_id.get(item.id)
        return filtered_item === undefined ? [] : [filtered_item]
      }))
      set_preview_selected_ids(current => current.filter(item_id => (
        !will_update_id_set.has(item_id) || filtered_item_by_id.has(item_id)
      )))
      setReload_key(key => key + 1)
      return true
    } catch (error) {
      console.error('更新预览项目标签失败', error)
      await appAlert('更新标签失败')
      return false
    }
  }

  const step_error_message = final_steps_error
  const progress_percent = packing
    ? Math.round((pack_progress?.checked ?? 0) / (pack_progress?.total || 1) * BULK_TRANSFORM_PROGRESS_MAX)
    : progress === null || progress.planned === 0
    ? 0
    : Math.min(
      BULK_TRANSFORM_PROGRESS_MAX,
      Math.round(
        progress.processed / progress.planned * BULK_TRANSFORM_PROGRESS_MAX,
      ),
    )
  const status_label = get_bulk_transform_status_label(running, progress?.phase)
  const status_color = running ? 'green' : 'yellow'

  return (
    <main
      className="bulk-transform-view"
      data-bulk-running={running ? 'true' : undefined}
      aria-busy={running || undefined}
    >
      <div className="bulk-transform-workspace">
        <section className="main-top-bar">
          <div className="main-top-bar-content">
            <h1 className="bulk-transform-title">批量转换</h1>
            <div
              className="bulk-transform-status-indicator"
              role="status"
              aria-live="polite"
            >
              <span className="bulk-transform-status-label">{status_label}</span>
              <span className="bulk-transform-status-led" aria-hidden="true">
                <LedIndicator
                  color={status_color}
                  mode="flicker"
                  pulseTrigger={flash_seq}
                  pulseKeeptime={BULK_TRANSFORM_LED_PULSE_HOLD_MS}
                  decayDuration={BULK_TRANSFORM_LED_DECAY_DURATION_MS}
                  decayFactor={BULK_TRANSFORM_LED_DECAY_FACTOR}
                />
              </span>
            </div>
          </div>
        </section>

        <div className="bulk-transform-content">
          <div className="bulk-transform-workbench">
            <section
              className={`bulk-transform-panel bulk-transform-filter-panel${running ? ' is-blocked' : ''}`}
              {...(running ? { inert: '' } : {})}
            >
              <div className="bulk-transform-filter-title">筛选器</div>
              <div className="bulk-transform-filter-bar">
                <ListingBar
                  option_nodes={[...filter_option_nodes, add_filter_node]}
                />
              </div>
              <div className="bulk-transform-match-summary" aria-live="polite">
                {!has_filter
                  ? '先设置至少一条筛选器。'
                  : matches_error !== null
                    ? `匹配项加载失败：${matches_error}`
                    : matches_loading
                      ? (
                        <>正在查找匹配项… 已找到 <TabularNumber value={match_count} /> 个 item</>
                      )
                      : (
                        <>匹配 <TabularNumber value={match_count} /> 个 item</>
                      )}
              </div>
              <p className="bulk-transform-filter-scope-note">
                批量转换只使用本页筛选器，不受侧边栏内容策略影响。
              </p>
              {has_filter && !matches_loading && matches_error === null && (
                <button
                  type="button"
                  className="bulk-transform-refresh"
                  disabled={running}
                  onClick={() => { clear_outcome(); setReload_key(key => key + 1) }}
                >重新查找匹配项</button>
              )}
            </section>

            <BulkTransformPreviewHead
              view_id={active_preview}
              existing_covers_only={pack_only}
              multi_select={preview_multi_select}
              on_select_all={preview_select_all}
              on_toggle_multi_select={toggle_preview_multi_select}
              on_view_change={set_preview_view_id}
              blocked={running}
            />

            <BulkTransformTagSidebar
              selected_items={preview_selected_items}
              on_items_update={update_preview_items}
              blocked={running}
            />

            <BulkTransformPreview
              items={preview_items}
              quick_tags={quick_tags}
              selected_id_list={preview_selected_ids}
              view_id={active_preview}
              multi_select={preview_multi_select}
              on_select_only={preview_select_only}
              on_toggle_select={preview_toggle_select}
              on_select_many={preview_select_many}
              blocked={running}
            />

            <div className="bulk-transform-operations-column">
            <section className="bulk-transform-panel bulk-transform-operations-panel">
            <div className="bulk-transform-operations-title">批量操作</div>
            <p className="bulk-transform-help">
              步骤按从上到下的顺序依次应用到每个匹配 item 上。JS 表达式在当前浏览器执行，可访问页面环境；$item 是当前 Item 的克隆，表达式必须同步返回。只应填写可信内容，并避免死循环。
            </p>

            {pack_enabled === false && (
              <p className="bulk-transform-help">未启用任何 Pack 用途。若需迁移，请在 YAML 配置 blob_pack.purposes 并重启服务。</p>
            )}
            {!pack_only && <label className="bulk-transform-concurrency">
              <span className="bulk-transform-concurrency-label">转换并发：</span>
              <TicksSlider
                ticks={BULK_TRANSFORM_CONCURRENCY_TICKS}
                value={concurrency}
                onChange={set_concurrency}
                disabled={running}
                ariaLabel="转换并发"
                trackWidth={BULK_TRANSFORM_SLIDER_TRACK_WIDTH_PX}
              />
            </label>}

            {steps.length > 0 && (
              <ol className="bulk-transform-steps">
                {steps.map((step, index) => (
                  <BulkStepRow
                    key={step.id}
                    step={step}
                    index={index}
                    total={steps.length}
                    allow_pack={index === steps.length - 1 && pack_enabled !== false}
                    before_pack={steps[index + 1]?.kind === 'migrate_to_pack'}
                    disabled={running}
                    on_change={change_step}
                    on_move={offset => move_step(index, offset)}
                    on_remove={() => remove_step(index)}
                  />
                ))}
              </ol>
            )}

            <div className="bulk-transform-add-step">
              <button
                type="button"
                className="bulk-transform-add-step-button"
                disabled={running}
                onClick={add_step}
              >添加步骤</button>
            </div>

            {running
              ? (
                <div
                  className="bulk-transform-progress"
                  role="status"
                  aria-live="polite"
                >
                  <h2 className="bulk-transform-progress-title">{packing ? '将 Blob 迁入 Pack' : '批量转换进行中'}</h2>
                  <div
                    className="bulk-transform-progress-meter"
                    role="progressbar"
                    aria-label="批量转换进度"
                    aria-valuemin={0}
                    aria-valuemax={BULK_TRANSFORM_PROGRESS_MAX}
                    aria-valuenow={progress_percent}
                  >
                    <SegmentLCDProgress progress={progress_percent} height={BULK_TRANSFORM_PROGRESS_HEIGHT_PX} />
                  </div>
                  {packing ? (
                    <>
                      <p>{pack_progress
                        ? `已检查 ${pack_progress.checked} / ${pack_progress.total} 个 Blob，已迁移 ${describePack(pack_progress)}`
                        : '正在复核最终引用…'}</p>
                      <button type="button" className="bulk-transform-refresh" disabled={stop_requested}
                        onClick={() => set_pause(!paused)}>{paused ? '继续迁移' : '本批完成后暂停'}</button>
                    </>
                  ) : progress === null
                    ? <p>正在锁定存储库…</p>
                    : (
                      <>
                        {progress.phase === 'waiting' && (
                          <p>
                            本批已解锁。等待 <TabularNumber value={BULK_TRANSFORM_RELOCK_DELAY_MS / MS_PER_SECOND} /> 秒后重新锁定并继续…
                          </p>
                        )}
                        <p className="bulk-transform-count-grid">
                          <span className="bulk-transform-count-label">计划处理</span>
                          <span><TabularNumber value={progress.planned} /> Items</span>
                          <span className="bulk-transform-count-label">已处理</span>
                          <span><TabularNumber value={progress.processed} /> Items</span>
                          <span className="bulk-transform-count-label">失败</span>
                          <span><TabularNumber value={progress.failed} /> Items</span>
                          <span className="bulk-transform-count-label">重新锁定</span>
                          <span><TabularNumber value={progress.relocks} /> 次</span>
                        </p>
                      </>
                    )}
                  <Button
                    type="button"
                    className="bulk-transform-stop"
                    color-theme={{
                      backgroundColor: 'hsl(43, 76%, 54%)',
                      fontColor: 'hsl(0, 0%, 100%)',
                    }}
                    disabled={stop_requested}
                    onClick={request_stop}
                  >{stop_requested ? '正在停止…' : '停止'}</Button>
                </div>
              )
              : result !== null
                ? (
                  <div
                    className={`bulk-transform-result ${result.stopped ? 'is-stopped' : ''}`}
                    role="status"
                  >
                    <strong className="bulk-transform-result-title">
                      {result.stopped ? '已停止' : '批量转换完成'}
                    </strong>
                    {pack_progress && <p>已迁移 {describePack(pack_progress)}</p>}
                    {!pack_only && <div className="bulk-transform-count-grid">
                      <span className="bulk-transform-count-label">已更新</span>
                      <span><TabularNumber value={result.updated} /></span>
                      <span className="bulk-transform-count-label">跳过</span>
                      <span><TabularNumber value={result.skipped} /></span>
                      <span className="bulk-transform-count-label">失败</span>
                      <span><TabularNumber value={result.failed} /></span>
                    </div>}
                    {result.failed > 0 && (
                      <div>
                        失败 item：{result.failed_item_ids.join(', ')}
                      </div>
                    )}
                  </div>
                )
                : run_error !== null
                  ? (
                    <div className="bulk-transform-result is-error" role="alert">
                      批量转换失败：{run_error}
                      {pack_progress && <p>已迁移 {describePack(pack_progress)}。可重新预览剩余文件。</p>}
                    </div>
                  )
              : (
                <Button
                  type="button"
                  className="bulk-transform-run"
                  color-theme="primary"
                  disabled={!can_run}
                  onClick={() => {
                    set_flash_seq(current => current + 1)
                    void execute()
                  }}
                >执行批量转换</Button>
              )}
            {!running && pack_retry && (
              <button type="button" className="bulk-transform-refresh" disabled={!can_run}
                onClick={() => void execute(pack_retry)}>继续剩余迁移（不重复修改 Item）</button>
            )}
            {!running && result === null && run_error === null && (
              <div className="bulk-transform-plan-summary" aria-live="polite">
                {step_error_message !== null
                  ? step_error_message
                  : matches_error !== null
                    ? `匹配项加载失败：${matches_error}`
                    : !has_filter
                      ? '当前没有可处理的 item。'
                      : matches_loading
                        ? (
                          <>正在查找匹配项… 已找到 <TabularNumber value={match_count} /> 个 item</>
                        )
                        : plan_error !== null
                          ? `计算将修改数量失败：${plan_error}`
                          : pack_plan && pack_preview
                            ? (
                              <>
                                {plan_loading && <div>已检查 {pack_preview.checked} / {pack_preview.total} 个 Blob…</div>}
                                {!pack_only && <div>将修改 {planned_count} 个 Item，再按最终引用迁移。</div>}
                                按当前引用预计迁移 {describePack(pack_preview)}。
                              </>
                            )
                          : plan_loading
                            ? (
                              <>正在计算将修改的 item… 已找到 <TabularNumber value={planned_count ?? 0} /> 个</>
                            )
                            : planned_count === null
                              ? '正在准备计算将修改的 item…'
                              : match_count === 0
                                ? '当前没有可处理的 item。'
                                : planned_count === 0
                                  ? '当前步骤不会改变任何匹配项。'
                                  : (
                                    <>将改动 <TabularNumber value={planned_count} /> 个 Item； 其余 <TabularNumber value={Math.max(0, match_count - planned_count)} /> 个则不会修改。</>
                                  )}
              </div>
            )}
          </section>
            </div>
          </div>
        </div>
      </div>
    </main>
  )
}
