import { useEffect, useMemo, useRef, useState } from 'react'

import { parseRawItems } from 'server/core/Item'
import type { Item, ItemID, Item_raw } from 'server/core/Item'
import type { Tag, TagID } from 'server/core/Tag'
import { requestAction } from 'web/api/action'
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
import BulkTagPicker from './BulkTagPicker'
import { build_bulk_transform_filter_groups } from './bulk-transform-filters'
import {
  BULK_TRANSFORM_CONCURRENCY_TICKS,
  BULK_TRANSFORM_RELOCK_DELAY_MS,
  BULK_TRANSFORM_UNLOCK_EVERY,
  describe_bulk_step,
  format_bulk_replace_missing_source_behavior,
  get_bulk_transform_status_label,
  run_bulk_transform_ids,
  validate_bulk_steps,
  type BulkReplaceMissingSourceBehavior,
  type BulkTagStep,
  type BulkTransformProgress,
  type BulkTransformResult,
} from './bulk-transform'
import {
  BULK_TRANSFORM_PREVIEW_LIMIT,
  load_bulk_transform_items_by_ids,
  scan_bulk_transform_ids,
} from './bulk-transform-scan'
import './index.scss'

const FILTER_SCAN_DEBOUNCE_MS = 250
const INITIAL_STEP_ID = 2
const BULK_TRANSFORM_LED_PULSE_HOLD_MS = 300
const BULK_TRANSFORM_LED_DECAY_DURATION_MS = 1500
const BULK_TRANSFORM_LED_DECAY_FACTOR = 0.9
const BULK_TRANSFORM_SLIDER_TRACK_WIDTH_PX = 220
const BULK_TRANSFORM_PROGRESS_MAX = 100
const BULK_TRANSFORM_PROGRESS_HEIGHT_PX = 38
const MS_PER_SECOND = 1000

type BulkStepDraft =
  | { id: number; kind: null }
  | { id: number; kind: 'remove'; tag: Tag | null }
  | { id: number; kind: 'append'; tag: Tag | null }
  | {
    id: number
    kind: 'replace'
    from: Tag | null
    to: Tag | null
    when_source_missing: BulkReplaceMissingSourceBehavior
  }

type BulkStepKind = Exclude<BulkStepDraft['kind'], null>

const BULK_STEP_KIND_OPTIONS: ReadonlyArray<{
  value: BulkStepKind
  label: string
}> = [
  { value: 'remove', label: '移除标签' },
  { value: 'append', label: '追加标签' },
  { value: 'replace', label: '替换标签' },
]

const BULK_REPLACE_MISSING_SOURCE_OPTIONS: ReadonlyArray<BulkReplaceMissingSourceBehavior> = [
  'append_target',
  'do_nothing',
]

function create_step_draft(id: number, kind: BulkStepKind): BulkStepDraft {
  if (kind === 'replace') {
    return { id, kind, from: null, to: null, when_source_missing: 'do_nothing' }
  }
  return { id, kind, tag: null }
}

function get_step_drafts_error(steps: readonly BulkStepDraft[]): string | null {
  if (steps.length === 0) {
    return '请至少添加一个步骤'
  }
  if (steps.some(step => step.kind === null)) {
    return '请选择步骤种类'
  }
  if (steps.some(step => (
    step.kind === 'replace'
      ? step.from === null || step.to === null
      : step.kind === 'remove' || step.kind === 'append'
        ? step.tag === null
        : false
  ))) {
    return '请为所有步骤选择标签'
  }
  if (steps.some(step => (
    step.kind === 'replace' && step.from?.id === step.to?.id
  ))) {
    return '替换步骤的前后标签不能相同'
  }
  return null
}

function to_complete_steps(steps: readonly BulkStepDraft[]): BulkTagStep[] {
  return steps.map<BulkTagStep>(step => {
    if (step.kind === null) {
      throw new Error('步骤种类未选择')
    }
    if (step.kind === 'replace') {
      return {
        id: step.id,
        kind: 'replace',
        from: step.from as Tag,
        to: step.to as Tag,
        when_source_missing: step.when_source_missing,
      }
    }
    return { id: step.id, kind: step.kind, tag: step.tag as Tag }
  })
}

function error_message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function StepTagPicker({
  tag,
  label,
  disabled,
  on_pick,
}: {
  tag: Tag | null
  label: string
  disabled: boolean
  on_pick: (tag: Tag) => void
}) {
  return (
    <BulkTagPicker
      tag={tag}
      label={label}
      disabled={disabled}
      on_pick={on_pick}
    />
  )
}

function BulkStepRow({
  step,
  index,
  total,
  disabled,
  on_change,
  on_move,
  on_remove,
}: {
  step: BulkStepDraft
  index: number
  total: number
  disabled: boolean
  on_change: (step: BulkStepDraft) => void
  on_move: (offset: -1 | 1) => void
  on_remove: () => void
}) {
  return (
    <li className="bulk-transform-step">
      <div className="bulk-transform-step-head">
        <span className="bulk-transform-step-number">步骤 {index + 1}</span>
        <select
          className="bulk-transform-step-kind-select"
          aria-label={`步骤 ${index + 1} 的步骤种类`}
          value={step.kind ?? ''}
          disabled={disabled}
          onChange={event => {
            const kind = event.target.value
            if (kind === 'remove' || kind === 'append' || kind === 'replace') {
              on_change(create_step_draft(step.id, kind))
            }
          }}
        >
          <option value="" disabled>请选择步骤种类</option>
          {BULK_STEP_KIND_OPTIONS.map(option => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <div className="bulk-transform-step-actions">
          <button
            type="button"
            disabled={disabled || index === 0}
            aria-label={`上移步骤 ${index + 1}`}
            title="上移"
            onClick={() => on_move(-1)}
          >↑</button>
          <button
            type="button"
            disabled={disabled || index === total - 1}
            aria-label={`下移步骤 ${index + 1}`}
            title="下移"
            onClick={() => on_move(1)}
          >↓</button>
          <button
            type="button"
            disabled={disabled}
            aria-label={`删除步骤 ${index + 1}`}
            title="删除步骤"
            onClick={on_remove}
          >×</button>
        </div>
      </div>
      {step.kind !== null && (
        <div className="bulk-transform-step-body">
          {step.kind === 'replace'
            ? (
              <>
                <div className="bulk-transform-step-field">
                  <span className="bulk-transform-step-field-label">源标签</span>
                  <StepTagPicker
                    tag={step.from}
                    label={`步骤 ${index + 1} 要替换的标签`}
                    disabled={disabled}
                    on_pick={from => on_change({ ...step, from })}
                  />
                </div>
                <div className="bulk-transform-step-field">
                  <span className="bulk-transform-step-field-label">目标标签</span>
                  <StepTagPicker
                    tag={step.to}
                    label={`步骤 ${index + 1} 替换后的标签`}
                    disabled={disabled}
                    on_pick={to => on_change({ ...step, to })}
                  />
                </div>
              </>
            )
            : (
              <div className="bulk-transform-step-field">
                <span className="bulk-transform-step-field-label">
                  {step.kind === 'remove' ? '要移除的标签' : '要追加的标签'}
                </span>
                <StepTagPicker
                  tag={step.tag}
                  label={`步骤 ${index + 1} ${
                    step.kind === 'remove' ? '要移除的标签' : '要追加的标签'
                  }`}
                  disabled={disabled}
                  on_pick={tag => on_change({ ...step, tag })}
                />
              </div>
            )}
        </div>
      )}
      {step.kind === 'replace' && step.from !== null && (
        <label className="bulk-transform-step-behavior">
          <span
            className="bulk-transform-step-behavior-prompt"
            title={`当无法找到「${step.from.name}」时，`}
          >
            <span>当无法找到</span>
            <span className="bulk-transform-step-behavior-tag">
              「{step.from.name}」
            </span>
            <span>时，</span>
          </span>
          <span className="bulk-transform-step-behavior-action">
            <span>要</span>
            <select
              value={step.when_source_missing}
              disabled={disabled}
              aria-label={`步骤 ${index + 1}：当无法找到「${step.from.name}」时，要`}
              onChange={event => {
                const value: BulkReplaceMissingSourceBehavior = (
                  event.target.value === 'append_target'
                    ? 'append_target'
                    : 'do_nothing'
                )
                on_change({ ...step, when_source_missing: value })
              }}
            >
              {BULK_REPLACE_MISSING_SOURCE_OPTIONS.map(behavior => (
                <option key={behavior} value={behavior}>
                  {format_bulk_replace_missing_source_behavior(
                    behavior,
                    step.to?.name ?? null,
                  )}
                </option>
              ))}
            </select>
          </span>
        </label>
      )}
    </li>
  )
}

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
  const [preview_multi_select, set_preview_multi_select] = useState(false)

  useEffect(() => {
    let cancelled = false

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
      void scan_bulk_transform_ids({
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
      }).then(ids => {
        if (cancelled) {
          return
        }
        set_match_count(ids.length)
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
    }
  }, [candidate_filter_groups, has_filter, reload_key])

  const preview_ids = useMemo(() => (
    first_fetched_ids.slice(0, BULK_TRANSFORM_PREVIEW_LIMIT)
  ), [first_fetched_ids])

  useEffect(() => {
    let cancelled = false
    if (preview_ids.length === 0) {
      set_preview_items([])
      return
    }
    void load_bulk_transform_items_by_ids(preview_ids)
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

  const [steps, set_steps] = useState<BulkStepDraft[]>(() => [{ id: 1, kind: null }])
  const next_step_id_ref = useRef(INITIAL_STEP_ID)
  const [running, set_running] = useState(false)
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
  const final_steps_error = complete_steps === null
    ? steps_error
    : validate_bulk_steps(complete_steps)

  useEffect(() => {
    let cancelled = false
    planned_ids_ref.current = []

    if (!has_filter || complete_steps === null) {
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
      void scan_bulk_transform_ids({
        filter_groups: candidate_filter_groups,
        steps: complete_steps,
        is_cancelled: () => cancelled,
        on_progress: (count) => {
          if (!cancelled) {
            set_planned_count(count)
          }
        },
      }).then(ids => {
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
    && planned_count > 0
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
    set_steps(current => [...current, { id, kind: null }])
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
    set_result(null)
    set_run_error(null)
  }

  async function request_bulk_action(
    action: 'lock' | 'unlock' | 'updateInLock',
    payload?: { id: Item['id']; data: { tags: TagID[] } },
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

  async function execute() {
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
    const confirmed = window.confirm(
      `筛选器匹配 ${match_count} 个 item，将修改其中 ${planned_count} 个。\n\n` +
      `${step_summary}\n\n` +
      `执行并发数：${concurrency}\n` +
      '使用 updateInLock 修改，不会刷新这些 item 的 update_date。\n' +
      `每执行 ${BULK_TRANSFORM_UNLOCK_EVERY} 次会解锁，等待 ` +
      `${BULK_TRANSFORM_RELOCK_DELAY_MS / MS_PER_SECOND} 秒后重新锁定。\n\n` +
      '建议先备份存储库并停止其它写入操作。是否继续？',
    )
    if (!confirmed) {
      return
    }

    stop_ref.current = false
    last_success_update_ref.current = 0
    set_stop_requested(false)
    set_result(null)
    set_run_error(null)
    set_progress(null)
    set_running(true)

    try {
      const run_result = await run_bulk_transform_ids({
        ids,
        total: match_count,
        steps: complete_steps,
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
      set_result(run_result)
    } catch (error) {
      console.error('批量转换失败', error)
      set_run_error(error_message(error))
    } finally {
      set_running(false)
      set_progress(null)
      set_stop_requested(false)
      setReload_key(key => key + 1)
    }
  }

  function request_stop() {
    stop_ref.current = true
    set_stop_requested(true)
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
    new_items: Pick<Item, 'id' | 'tags'>[],
  ): Promise<boolean> {
    clear_outcome()
    const will_update_ids = new_items.map(item => item.id)
    const will_update_id_set = new Set(will_update_ids)
    try {
      for (const item of new_items) {
        const tags = [...new Set(item.tags)]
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
      window.alert('更新标签失败')
      return false
    }
  }

  const step_error_message = final_steps_error
  const progress_percent = progress === null || progress.planned === 0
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
                  onClick={() => setReload_key(key => key + 1)}
                >重新查找匹配项</button>
              )}
            </section>

            <BulkTransformPreviewHead
              view_id={preview_view_id}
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
              view_id={preview_view_id}
              multi_select={preview_multi_select}
              on_select_only={preview_select_only}
              on_toggle_select={preview_toggle_select}
              blocked={running}
            />

            <div className="bulk-transform-operations-column">
            <section className="bulk-transform-panel bulk-transform-operations-panel">
            <div className="bulk-transform-operations-title">批量操作</div>
            <p className="bulk-transform-help">
              步骤按从上到下的顺序依次应用到每个匹配 item 的标签上。
            </p>

            <label className="bulk-transform-concurrency">
              <span className="bulk-transform-concurrency-label">转换并发：</span>
              <TicksSlider
                ticks={BULK_TRANSFORM_CONCURRENCY_TICKS}
                value={concurrency}
                onChange={set_concurrency}
                disabled={running}
                ariaLabel="转换并发"
                trackWidth={BULK_TRANSFORM_SLIDER_TRACK_WIDTH_PX}
              />
            </label>

            {steps.length > 0 && (
              <ol className="bulk-transform-steps">
                {steps.map((step, index) => (
                  <BulkStepRow
                    key={step.id}
                    step={step}
                    index={index}
                    total={steps.length}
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
                  <h2 className="bulk-transform-progress-title">批量转换进行中</h2>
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
                  {progress === null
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
                  <button
                    type="button"
                    className="bulk-transform-stop"
                    disabled={stop_requested}
                    onClick={request_stop}
                  >{stop_requested ? '正在停止…' : '停止'}</button>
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
                    <div className="bulk-transform-count-grid">
                      <span className="bulk-transform-count-label">已更新</span>
                      <span><TabularNumber value={result.updated} /></span>
                      <span className="bulk-transform-count-label">跳过</span>
                      <span><TabularNumber value={result.skipped} /></span>
                      <span className="bulk-transform-count-label">失败</span>
                      <span><TabularNumber value={result.failed} /></span>
                    </div>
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
                    </div>
                  )
              : (
                <button
                  type="button"
                  className="bulk-transform-run"
                  disabled={!can_run}
                  onClick={() => {
                    set_flash_seq(current => current + 1)
                    void execute()
                  }}
                >执行批量转换</button>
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
