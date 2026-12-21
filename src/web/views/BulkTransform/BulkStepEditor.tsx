import { to_tag_snapshot, type Tag, type TagSnapshot } from '../../../shared/tag'

import BulkTagPicker from './BulkTagPicker'
import {
  format_bulk_replace_missing_source_behavior,
  type BulkReplaceMissingSourceBehavior,
  type BulkTagStep,
} from './bulk-transform'

export type BulkStepDraft =
  | { id: number; kind: null }
  | { id: number; kind: 'remove'; tag: TagSnapshot | null }
  | { id: number; kind: 'append'; tag: TagSnapshot | null }
  | {
    id: number
    kind: 'replace'
    from: TagSnapshot | null
    to: TagSnapshot | null
    when_source_missing: BulkReplaceMissingSourceBehavior
  }

export type BulkStepKind = Exclude<BulkStepDraft['kind'], null>

export const BULK_STEP_KIND_OPTIONS: ReadonlyArray<{
  value: BulkStepKind
  label: string
}> = [
  { value: 'remove', label: '移除标签' },
  { value: 'append', label: '追加标签' },
  { value: 'replace', label: '替换标签' },
]

export const BULK_REPLACE_MISSING_SOURCE_OPTIONS: ReadonlyArray<BulkReplaceMissingSourceBehavior> = [
  'append_target',
  'do_nothing',
]

export function create_step_draft(id: number, kind: BulkStepKind): BulkStepDraft {
  if (kind === 'replace') {
    return { id, kind, from: null, to: null, when_source_missing: 'do_nothing' }
  }
  return { id, kind, tag: null }
}

export function get_step_drafts_error(steps: readonly BulkStepDraft[]): string | null {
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

export function to_complete_steps(steps: readonly BulkStepDraft[]): BulkTagStep[] {
  return steps.map<BulkTagStep>(step => {
    if (step.kind === null) {
      throw new Error('步骤种类未选择')
    }
    if (step.kind === 'replace') {
      return {
        id: step.id,
        kind: 'replace',
        from: step.from as TagSnapshot,
        to: step.to as TagSnapshot,
        when_source_missing: step.when_source_missing,
      }
    }
    return { id: step.id, kind: step.kind, tag: step.tag as TagSnapshot }
  })
}

export function error_message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function StepTagPicker({
  tag,
  label,
  disabled,
  on_pick,
}: {
  tag: TagSnapshot | null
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

export function BulkStepRow({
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
                    on_pick={from => on_change({ ...step, from: to_tag_snapshot(from) })}
                  />
                </div>
                <div className="bulk-transform-step-field">
                  <span className="bulk-transform-step-field-label">目标标签</span>
                  <StepTagPicker
                    tag={step.to}
                    label={`步骤 ${index + 1} 替换后的标签`}
                    disabled={disabled}
                    on_pick={to => on_change({ ...step, to: to_tag_snapshot(to) })}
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
                  on_pick={tag => on_change({ ...step, tag: to_tag_snapshot(tag) })}
                />
              </div>
            )}
        </div>
      )}
      {step.kind === 'replace' && step.from !== null && (
        <label className="bulk-transform-step-behavior">
          <span
            className="bulk-transform-step-behavior-prompt"
            title={`当无法找到「${step.from.title}」时，`}
          >
            <span>当无法找到</span>
            <span className="bulk-transform-step-behavior-tag">
              「{step.from.title}」
            </span>
            <span>时，</span>
          </span>
          <span className="bulk-transform-step-behavior-action">
            <span>要</span>
            <select
              value={step.when_source_missing}
              disabled={disabled}
              aria-label={`步骤 ${index + 1}：当无法找到「${step.from.title}」时，要`}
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
                    step.to?.title ?? null,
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
