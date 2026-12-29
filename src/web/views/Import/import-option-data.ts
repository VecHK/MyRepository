import type { Item, ItemID } from '../../../shared/item'
import type { TagSnapshot, TagID } from '../../../shared/tag'
import {
  apply_bulk_tag_steps,
  is_bulk_tag_step,
  type BulkStep,
} from '../../../shared/bulk-transform-steps'
import { validate_bulk_steps } from '../BulkTransform/bulk-transform'
import {
  IMPORT_WHITEBOARD_ATTRIBUTE,
  parseImportWhiteboardPosition,
  type ImportWhiteboardPosition,
} from './import-whiteboard-data'

export const IMPORT_OPTIONS_TAG_NAME = 'sys/repository_import_options'
export const IMPORT_OPTION_SCHEMA_VERSION = 5
const IMPORT_OPTION_STEPS_ATTRIBUTE = 'steps'
const IMPORT_OPTION_CHILD_MODE_ATTRIBUTE = 'child_mode'
const IMPORT_OPTION_CHILD_DEPTH_ATTRIBUTE = 'child_depth'
const IMPORT_OPTION_CHILD_STEPS_ATTRIBUTE = 'child_steps'
const IMPORT_OPTION_ACCEPT_MODE_ATTRIBUTE = 'accept_mode'
const IMPORT_OPTION_ACCEPT_DEPTH_ATTRIBUTE = 'accept_depth'

export const IMPORT_OPTION_CHILD_MODES = ['none', 'same', 'different'] as const
export type ImportOptionChildMode = (typeof IMPORT_OPTION_CHILD_MODES)[number]
export const IMPORT_OPTION_ACCEPT_MODES = ['any', 'leaf_only', 'max_depth'] as const
export type ImportOptionAcceptMode = (typeof IMPORT_OPTION_ACCEPT_MODES)[number]

export type ImportUploadOption = {
  id: ItemID
  name: string
  steps: BulkStep[]
  position: ImportWhiteboardPosition | null
  child_mode: ImportOptionChildMode
  child_depth: number
  child_steps: BulkStep[]
  accept_mode: ImportOptionAcceptMode
  accept_depth: number
}

export type ImportOptionChildSettings = Pick<
  ImportUploadOption,
  'child_mode' | 'child_depth' | 'child_steps'
>

export function defaultImportOptionChildSettings(): ImportOptionChildSettings {
  return { child_mode: 'none', child_depth: 0, child_steps: [] }
}

export type ImportOptionRuleSettings = ImportOptionChildSettings & {
  accept_mode: ImportOptionAcceptMode
  accept_depth: number
}

export function defaultImportOptionRuleSettings(): ImportOptionRuleSettings {
  return { ...defaultImportOptionChildSettings(), accept_mode: 'any', accept_depth: 1 }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseStoredTag(value: unknown): TagSnapshot | null {
  if (!isRecord(value)) {
    return null
  }
  const { id, title, attributes } = value
  if (
    typeof id !== 'number'
    || !Number.isSafeInteger(id)
    || id <= 0
    || typeof title !== 'string'
    || title.length === 0
  ) {
    return null
  }
  return {
    id: id as TagID,
    title,
    attributes: isRecord(attributes) ? attributes as TagSnapshot['attributes'] : {},
  }
}

export function serializeImportOptionSteps(steps: readonly BulkStep[]): string {
  return JSON.stringify(steps)
}

export function parseImportOptionSteps(value: unknown): BulkStep[] | null {
  let parsed = value
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed)
    } catch {
      return null
    }
  }
  if (!Array.isArray(parsed)) {
    return null
  }

  const steps: BulkStep[] = []
  for (const candidate of parsed) {
    if (!isRecord(candidate) || typeof candidate.id !== 'number') {
      return null
    }
    let step: BulkStep
    if (candidate.kind === 'remove' || candidate.kind === 'append') {
      const tag = parseStoredTag(candidate.tag)
      if (tag === null) {
        return null
      }
      step = { id: candidate.id, kind: candidate.kind, tag }
    } else if (candidate.kind === 'replace') {
      const from = parseStoredTag(candidate.from)
      const to = parseStoredTag(candidate.to)
      const when_source_missing = candidate.when_source_missing
      if (
        from === null
        || to === null
        || (when_source_missing !== 'append_target' && when_source_missing !== 'do_nothing')
      ) {
        return null
      }
      step = {
        id: candidate.id,
        kind: 'replace',
        from,
        to,
        when_source_missing,
      }
    } else if (candidate.kind === 'set_kind') {
      if (typeof candidate.value !== 'string') {
        return null
      }
      step = { id: candidate.id, kind: 'set_kind', value: candidate.value }
    } else if (candidate.kind === 'set_attributes') {
      if (
        (candidate.source !== 'literal' && candidate.source !== 'expression')
        || typeof candidate.value !== 'string'
      ) {
        return null
      }
      step = {
        id: candidate.id,
        kind: 'set_attributes',
        source: candidate.source,
        value: candidate.value,
      }
    } else if (candidate.kind === 'set_release_date') {
      if (candidate.source !== 'literal' && candidate.source !== 'expression') {
        return null
      }
      if (candidate.source === 'literal') {
        if (typeof candidate.value !== 'string' && candidate.value !== null) {
          return null
        }
        step = {
          id: candidate.id,
          kind: 'set_release_date',
          source: 'literal',
          value: candidate.value,
        }
      } else {
        if (typeof candidate.value !== 'string') {
          return null
        }
        step = {
          id: candidate.id,
          kind: 'set_release_date',
          source: 'expression',
          value: candidate.value,
        }
      }
    } else {
      return null
    }
    if (!is_bulk_tag_step(step)) {
      if (validate_bulk_steps([step]) !== null) {
        return null
      }
    }
    steps.push(step)
  }
  return steps
}

function parseChildMode(value: unknown): ImportOptionChildMode | null {
  return value === 'none' || value === 'same' || value === 'different' ? value : null
}

function parseAcceptMode(value: unknown): ImportOptionAcceptMode | null {
  return value === 'any' || value === 'leaf_only' || value === 'max_depth' ? value : null
}

export function parseImportUploadOption(item: Item): ImportUploadOption | null {
  const name = item.title.trim()
  if (name.length === 0) {
    return null
  }
  const steps = parseImportOptionSteps(item.attributes[IMPORT_OPTION_STEPS_ATTRIBUTE])
  if (steps === null) {
    return null
  }
  const version = item.attributes.version
  if (version === undefined) {
    // Legacy options had no child rule and only changed the dragged Item.
    return {
      id: item.id,
      name,
      steps,
      position: parseImportWhiteboardPosition(item.attributes),
      child_mode: 'none',
      child_depth: 0,
      child_steps: [],
      accept_mode: 'any',
      accept_depth: 1,
    }
  }
  if (
    version !== 2
    && version !== 3
    && version !== 4
    && version !== IMPORT_OPTION_SCHEMA_VERSION
  ) {
    return null
  }
  const child_mode = parseChildMode(item.attributes[IMPORT_OPTION_CHILD_MODE_ATTRIBUTE])
  const child_depth = item.attributes[IMPORT_OPTION_CHILD_DEPTH_ATTRIBUTE]
  const child_steps = parseImportOptionSteps(item.attributes[IMPORT_OPTION_CHILD_STEPS_ATTRIBUTE])
  if (
    child_mode === null
    || typeof child_depth !== 'number'
    || !Number.isSafeInteger(child_depth)
    || child_depth < 0
    || child_steps === null
    || (child_mode === 'different' && child_steps.length === 0)
  ) {
    return null
  }
  const accept_mode = version === 2
    ? 'any' as const
    : parseAcceptMode(item.attributes[IMPORT_OPTION_ACCEPT_MODE_ATTRIBUTE])
  if (accept_mode === null) {
    return null
  }
  if (version === 3 && accept_mode === 'max_depth') {
    return null
  }
  const accept_depth = version === 4 || version === IMPORT_OPTION_SCHEMA_VERSION
    ? item.attributes[IMPORT_OPTION_ACCEPT_DEPTH_ATTRIBUTE]
    : 1
  if (
    typeof accept_depth !== 'number'
    || !Number.isSafeInteger(accept_depth)
    || accept_depth < 0
    || (accept_mode === 'max_depth' && accept_depth < 1)
  ) {
    return null
  }
  return {
    id: item.id,
    name,
    steps,
    position: parseImportWhiteboardPosition(item.attributes),
    child_mode,
    child_depth,
    child_steps,
    accept_mode,
    accept_depth,
  }
}

export function serializeImportOptionAttributes(
  option: Pick<
    ImportUploadOption,
    'steps' | 'position' | 'child_mode' | 'child_depth' | 'child_steps' | 'accept_mode' | 'accept_depth'
  >,
): Item['attributes'] {
  return {
    version: IMPORT_OPTION_SCHEMA_VERSION,
    [IMPORT_OPTION_STEPS_ATTRIBUTE]: serializeImportOptionSteps(option.steps),
    [IMPORT_OPTION_CHILD_MODE_ATTRIBUTE]: option.child_mode,
    [IMPORT_OPTION_CHILD_DEPTH_ATTRIBUTE]: option.child_depth,
    [IMPORT_OPTION_CHILD_STEPS_ATTRIBUTE]: serializeImportOptionSteps(option.child_steps),
    [IMPORT_OPTION_ACCEPT_MODE_ATTRIBUTE]: option.accept_mode,
    [IMPORT_OPTION_ACCEPT_DEPTH_ATTRIBUTE]: option.accept_depth,
    ...(option.position === null ? {} : {
      [IMPORT_WHITEBOARD_ATTRIBUTE]: { x: option.position.x, y: option.position.y },
    }),
  }
}

export function isCurrentImportOptionSchema(attributes: Item['attributes']): boolean {
  return attributes.version === IMPORT_OPTION_SCHEMA_VERSION
}

export function getImportOptionChildSteps(
  option: ImportUploadOption,
  child_depth: number,
): readonly BulkStep[] | null {
  if (
    !Number.isSafeInteger(child_depth)
    || child_depth < 1
    || option.child_mode === 'none'
    || (option.child_depth !== 0 && child_depth > option.child_depth)
  ) {
    return null
  }
  return option.child_mode === 'same' ? option.steps : option.child_steps
}

export function getImportOptionAcceptDepth(
  option: Pick<ImportUploadOption, 'accept_mode' | 'accept_depth'>,
): number | null {
  if (option.accept_mode === 'any') return null
  return option.accept_mode === 'leaf_only' ? 0 : option.accept_depth
}

export function importOptionAcceptsSubtreeDepth(
  option: Pick<ImportUploadOption, 'accept_mode' | 'accept_depth'>,
  max_child_depth: number,
): boolean {
  const limit = getImportOptionAcceptDepth(option)
  return limit === null || max_child_depth <= limit
}

export function importOptionAcceptsDropSource(
  option: Pick<ImportUploadOption, 'accept_mode' | 'accept_depth'>,
  source: { kind: 'file' | 'folder' },
): boolean {
  return importOptionAcceptsSubtreeDepth(option, source.kind === 'file' ? 0 : 1)
}

export function getImportOptionTagIds(option: ImportUploadOption): TagID[] {
  return apply_bulk_tag_steps([], option.steps)
}
