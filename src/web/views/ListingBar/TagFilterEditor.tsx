import type { CSSProperties } from 'react'

import type { Tag } from '../../../shared/tag'
import TagSearchPicker from '../../components/TagSearchPicker'

import { getTagColor, QUICK_TAG_COLOR_HEX, QUICK_TAG_COLORS } from '../../../shared/quick-tags'
import {
  getTagStickerTilt,
  getTagStickerTone,
  TagStickerIcon,
  type TagStickerTone,
} from '../sidebar-tag-sticker'
import MenuSelect from '../../components/Menu/MenuSelect'
import type { TagOption } from '../sidebar'
import {
  LEGACY_TAG_FILTER_MEANING,
  TAG_FILTER_MEANINGS,
  getTagFilterMeaning,
  getTagFilterMeaningLabel,
  type ClientFilterValue,
  type TagFilterMeaning,
  type TagFilterMeaningChoice,
} from './filter-data'

function tag_to_option(tag: Tag): TagOption {
  const color = getTagColor(tag.attributes)
  return {
    value: tag.id,
    label: tag.title,
    color: color === null ? '#8e8e93' : QUICK_TAG_COLOR_HEX[color],
    tone: getTagStickerTone(tag),
  }
}

function get_option_tone(option: TagOption): TagStickerTone {
  if (option.tone !== undefined) {
    return option.tone
  }
  return QUICK_TAG_COLORS.find(color => QUICK_TAG_COLOR_HEX[color] === option.color) ?? 'none'
}

function TagFilterPicker({
  selected_options,
  onSelectedChange,
}: {
  selected_options: TagOption[]
  onSelectedChange(selected_options: TagOption[]): void
}) {
  function toggle_option(option: TagOption) {
    const selected = selected_options.some(current => current.value === option.value)
    if (selected) {
      onSelectedChange(selected_options.filter(current => current.value !== option.value))
    } else {
      onSelectedChange([...selected_options, option])
    }
  }

  return (
    <div className="tag-filter-picker">
      {selected_options.length > 0 && (
        <div className="tag-filter-selected">
          {selected_options.map(option => (
            <span
              key={option.value}
              className="sidebar-tag-sticker tag-filter-selected-chip"
              data-tone={get_option_tone(option)}
              style={{
                '--tag-tilt': `${getTagStickerTilt(option.value)}deg`,
              } as CSSProperties}
            >
              <TagStickerIcon className="sidebar-tag-sticker-icon" />
              <span className="sidebar-tag-sticker-label">{option.label}</span>
              <button
                type="button"
                className="sidebar-tag-sticker-remove"
                aria-label={`移除标签 ${option.label}`}
                onClick={() => toggle_option(option)}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                >
                  <path d="m4 4 8 8M12 4l-8 8" />
                </svg>
              </button>
            </span>
          ))}
        </div>
      )}
      <TagSearchPicker
        selected_tag_ids={selected_options.map(option => option.value)}
        on_pick={tag => toggle_option(tag_to_option(tag))}
        placeholder="请选择一个或多个标签"
        aria_label="搜索标签"
      />
    </div>
  )
}

export function describeTagFilter(value: ClientFilterValue<'has_tag'>): string {
  const meaning = getTagFilterMeaning(value)
  if (
    meaning !== 'no_tags'
    && meaning !== 'has_any_tag'
    && value.input.length === 0
  ) {
    return '标签：未选择'
  }
  return `标签：${getTagFilterMeaningLabel(meaning, value.input)}`
}

export default function TagFilterEditor({
  value,
  onChange,
  onClickRemove,
}: {
  value: ClientFilterValue<'has_tag'>
  onChange(value: Partial<ClientFilterValue<'has_tag'>>): void
  onClickRemove(): void
}) {
  const meaning = getTagFilterMeaning(value)
  const meaning_uses_tags = meaning !== 'no_tags' && meaning !== 'has_any_tag'
  const meaning_options: Array<{
    value: TagFilterMeaningChoice
    label: string
  }> = TAG_FILTER_MEANINGS.map(meaning_option => ({
    value: meaning_option,
    label: getTagFilterMeaningLabel(meaning_option, value.input),
  }))
  if (meaning === LEGACY_TAG_FILTER_MEANING) {
    meaning_options.push({
      value: meaning,
      label: getTagFilterMeaningLabel(meaning, value.input),
    })
  }

  function change_meaning(next_meaning: TagFilterMeaningChoice) {
    if (next_meaning === LEGACY_TAG_FILTER_MEANING) {
      return
    }
    onChange({
      meaning: next_meaning as TagFilterMeaning,
      quantifier: undefined,
      operator: undefined,
    })
  }

  return (
    <div className="tag-filter-modal">
      <div className="tag-filter-head">
        <span className="tag-filter-field">意思：</span>
        <MenuSelect
          value={meaning}
          options={meaning_options}
          label="标签筛选意思"
          triggerClass="tag-filter-menu-button"
          menuClass="tag-filter-menu-popover"
          onChange={change_meaning}
        >
          {getTagFilterMeaningLabel(meaning, value.input)}
          <span className="tag-filter-menu-caret" aria-hidden="true">⌄</span>
        </MenuSelect>
        <button
          type="button"
          className="tag-filter-remove"
          aria-label="移除标签筛选"
          title="移除标签筛选"
          onClick={onClickRemove}
        >移除</button>
      </div>
      {meaning_uses_tags && (
        <TagFilterPicker
          selected_options={value.input}
          onSelectedChange={input => onChange({ input })}
        />
      )}
    </div>
  )
}
