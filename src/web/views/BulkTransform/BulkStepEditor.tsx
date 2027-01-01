import { to_tag_snapshot, type Tag, type TagSnapshot } from '../../../shared/tag'
import MenuSelect from '../../components/Menu/MenuSelect'

import { dateTimeLocalToIso, isoToDateTimeLocal } from '../ListingBar/date-time-local'
import BulkTagPicker from './BulkTagPicker'
import {
  format_bulk_replace_missing_source_behavior,
  type BulkReplaceMissingSourceBehavior,
  type BulkStep,
  type BulkStepSource,
  validate_bulk_steps,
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
  | { id: number; kind: 'set_kind'; value: string }
  | { id: number; kind: 'set_attributes'; source: BulkStepSource; value: string }
  | { id: number; kind: 'set_release_date'; source: BulkStepSource; value: string }
  | { id: number; kind: 'migrate_to_pack' }

export type BulkStepKind = Exclude<BulkStepDraft['kind'], null>

export const BULK_STEP_KIND_OPTIONS: ReadonlyArray<{
  value: BulkStepKind
  label: string
}> = [
  { value: 'remove', label: '移除标签' },
  { value: 'append', label: '追加标签' },
  { value: 'replace', label: '替换标签' },
  { value: 'set_kind', label: '设置 kind' },
  { value: 'set_attributes', label: '设置 attributes' },
  { value: 'set_release_date', label: '设置 release_date' },
  { value: 'migrate_to_pack', label: '将 Blob 迁入 Pack' },
]

export const BULK_REPLACE_MISSING_SOURCE_OPTIONS: ReadonlyArray<BulkReplaceMissingSourceBehavior> = [
  'append_target',
  'do_nothing',
]

const BULK_STEP_SOURCE_OPTIONS: ReadonlyArray<{
  value: BulkStepSource
  label: string
}> = [
  { value: 'literal', label: '直接输入' },
  { value: 'expression', label: 'JS 表达式' },
]

export function create_step_draft(id: number, kind: BulkStepKind): BulkStepDraft {
  if (kind === 'migrate_to_pack') return { id, kind }
  if (kind === 'replace') {
    return { id, kind, from: null, to: null, when_source_missing: 'do_nothing' }
  }
  if (kind === 'remove' || kind === 'append') {
    return { id, kind, tag: null }
  }
  if (kind === 'set_kind') {
    return { id, kind, value: '' }
  }
  if (kind === 'set_attributes') {
    return { id, kind, source: 'literal', value: '' }
  }
  return { id, kind, source: 'literal', value: '' }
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
  const error = validate_bulk_steps(to_complete_steps(steps))
  if (error === null) {
    return null
  }
  return error.replace(/^步骤 (\d+)：/, (whole, raw_id: string) => {
    const index = steps.findIndex(step => step.id === Number(raw_id))
    return index === -1 ? whole : `步骤 ${index + 1}：`
  })
}

export function to_step_draft(step: BulkStep): BulkStepDraft {
  if (step.kind === 'set_release_date' && step.source === 'literal') {
    return { ...step, value: step.value ?? '' }
  }
  return step
}

export function to_complete_steps(steps: readonly BulkStepDraft[]): BulkStep[] {
  return steps.map<BulkStep>(step => {
    if (step.kind === 'migrate_to_pack') return step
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
    if (step.kind === 'remove') {
      return { id: step.id, kind: 'remove', tag: step.tag as TagSnapshot }
    }
    if (step.kind === 'append') {
      return { id: step.id, kind: 'append', tag: step.tag as TagSnapshot }
    }
    if (step.kind === 'set_kind') {
      return { id: step.id, kind: 'set_kind', value: step.value.trim() }
    }
    if (step.kind === 'set_attributes') {
      return {
        id: step.id,
        kind: 'set_attributes',
        source: step.source,
        value: step.value,
      }
    }
    if (step.source === 'literal') {
      return {
        id: step.id,
        kind: 'set_release_date',
        source: 'literal',
        value: step.value === '' ? null : step.value,
      }
    }
    return {
      id: step.id,
      kind: 'set_release_date',
      source: 'expression',
      value: step.value,
    }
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
  allow_pack = false,
  before_pack = false,
  on_change,
  on_move,
  on_remove,
}: {
  step: BulkStepDraft
  index: number
  total: number
  disabled: boolean
  allow_pack?: boolean
  before_pack?: boolean
  on_change: (step: BulkStepDraft) => void
  on_move: (offset: -1 | 1) => void
  on_remove: () => void
}) {
  return (
    <li className="bulk-transform-step">
      <div className="bulk-transform-step-head">
        <span className="bulk-transform-step-number">步骤 {index + 1}</span>
        <MenuSelect
          label={`步骤 ${index + 1} 的步骤种类`}
          placeholder="请选择步骤种类"
          value={step.kind}
          options={BULK_STEP_KIND_OPTIONS.filter(option => allow_pack || option.value !== 'migrate_to_pack')}
          disabled={disabled}
          onChange={kind => on_change(create_step_draft(step.id, kind))}
        />
        <div className="bulk-transform-step-actions">
          <button
            type="button"
            disabled={disabled || index === 0 || step.kind === 'migrate_to_pack'}
            aria-label={`上移步骤 ${index + 1}`}
            title="上移"
            onClick={() => on_move(-1)}
          >↑</button>
          <button
            type="button"
            disabled={disabled || index === total - 1 || before_pack}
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
          {step.kind === 'migrate_to_pack' && (
            <span className="bulk-transform-step-hint">
              最后迁移匹配项及全部后代引用的原文件、已有缩略图、属性和文档中的 Blob。仅处理已启用 Pack 且未超阈值的独立文件，按实际存储位置去重。迁移不修改 Item 或时间戳。
            </span>
          )}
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
            : step.kind === 'remove' || step.kind === 'append'
              ? (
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
              )
              : step.kind === 'set_kind'
                ? (
                  <div className="bulk-transform-step-field">
                    <span className="bulk-transform-step-field-label">kind 值</span>
                    <input
                      className="bulk-transform-step-input"
                      value={step.value}
                      placeholder="例如 author"
                      disabled={disabled}
                      spellCheck={false}
                      autoCapitalize="off"
                      autoCorrect="off"
                      onChange={event => on_change({
                        ...step,
                        value: event.currentTarget.value,
                      })}
                    />
                    <span className="bulk-transform-step-hint">
                      仅对 entity 生效；使用小写 slug（1–64 个字符，仅 a-z、0-9、.、_、-）。
                    </span>
                  </div>
                )
                : step.kind === 'set_attributes'
                  ? (
                    <>
                      <div className="bulk-transform-step-field">
                        <span className="bulk-transform-step-field-label">值来源</span>
                        <MenuSelect
                          label={`步骤 ${index + 1} attributes 的值来源`}
                          value={step.source}
                          options={BULK_STEP_SOURCE_OPTIONS}
                          disabled={disabled}
                          onChange={source => on_change({ ...step, source, value: '' })}
                        />
                      </div>
                      <label className="bulk-transform-step-field">
                        <span className="bulk-transform-step-field-label">
                          {step.source === 'literal'
                            ? 'attributes（JSON 对象）'
                            : 'attributes JS 表达式'}
                        </span>
                        <textarea
                          className="bulk-transform-step-textarea"
                          rows={3}
                          value={step.value}
                          placeholder={step.source === 'literal'
                            ? '{"foo": "bar"}'
                            : "({ ...$item.attributes, foo: 'bar' })"}
                          disabled={disabled}
                          spellCheck={false}
                          onChange={event => on_change({
                            ...step,
                            value: event.currentTarget.value,
                          })}
                        />
                        <span className="bulk-transform-step-hint">
                          {step.source === 'literal'
                            ? '会整体替换 attributes，而不是合并。输入必须是 JSON 对象。'
                            : '可用 $item（当前 Item 的克隆，修改它不会影响原 Item）；需同步返回 JSON 对象。表达式在当前页面执行，只应填写可信内容。'}
                        </span>
                      </label>
                    </>
                  )
                  : step.kind === 'set_release_date'
                    ? (
                      <>
                        <div className="bulk-transform-step-field">
                          <span className="bulk-transform-step-field-label">值来源</span>
                          <MenuSelect
                            label={`步骤 ${index + 1} release_date 的值来源`}
                            value={step.source}
                            options={BULK_STEP_SOURCE_OPTIONS}
                            disabled={disabled}
                            onChange={source => on_change({ ...step, source, value: '' })}
                          />
                        </div>
                        {step.source === 'literal'
                          ? (
                            <label className="bulk-transform-step-field">
                              <span className="bulk-transform-step-field-label">release_date</span>
                              <input
                                className="bulk-transform-step-input"
                                type="datetime-local"
                                value={isoToDateTimeLocal(step.value)}
                                disabled={disabled}
                                onChange={event => on_change({
                                  ...step,
                                  value: dateTimeLocalToIso(event.currentTarget.value),
                                })}
                              />
                              <span className="bulk-transform-step-hint">留空表示清空 release_date。</span>
                            </label>
                          )
                          : (
                            <label className="bulk-transform-step-field">
                              <span className="bulk-transform-step-field-label">release_date JS 表达式</span>
                              <textarea
                                className="bulk-transform-step-textarea"
                                rows={2}
                                value={step.value}
                                placeholder="new Date() 或 null"
                                disabled={disabled}
                                spellCheck={false}
                                onChange={event => on_change({
                                  ...step,
                                  value: event.currentTarget.value,
                                })}
                              />
                              <span className="bulk-transform-step-hint">
                                可用 $item；返回 Date、ISO 时间字符串、毫秒时间戳或 null（清空），必须同步。只应填写可信内容。
                              </span>
                            </label>
                          )}
                      </>
                    )
                    : null}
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
            <MenuSelect
              label={`步骤 ${index + 1}：当无法找到「${step.from.title}」时，要`}
              value={step.when_source_missing}
              options={BULK_REPLACE_MISSING_SOURCE_OPTIONS.map(value => ({
                value,
                label: format_bulk_replace_missing_source_behavior(value, step.to?.title ?? null),
              }))}
              disabled={disabled}
              onChange={when_source_missing => on_change({ ...step, when_source_missing })}
            />
          </span>
        </label>
      )}
    </li>
  )
}
