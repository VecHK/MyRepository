import type { Item, ItemID } from '../../../shared/item'
import type { TagSnapshot, TagID } from '../../../shared/tag'
import {
  apply_bulk_tag_steps,
  type BulkTagStep,
} from '../../../shared/bulk-transform-steps'
import {
  IMPORT_WHITEBOARD_ATTRIBUTE,
  parseImportWhiteboardPosition,
  type ImportWhiteboardPosition,
} from './import-whiteboard-data'

export const IMPORT_OPTIONS_TAG_NAME = 'sys/repository_import_options'
export const IMPORT_OPTION_SCHEMA_VERSION = 3
const IMPORT_OPTION_STEPS_ATTRIBUTE = 'steps'
const IMPORT_OPTION_CHILD_MODE_ATTRIBUTE = 'child_mode'
const IMPORT_OPTION_CHILD_DEPTH_ATTRIBUTE = 'child_depth'
const IMPORT_OPTION_CHILD_STEPS_ATTRIBUTE = 'child_steps'
const IMPORT_OPTION_ACCEPT_MODE_ATTRIBUTE = 'accept_mode'

export const IMPORT_OPTION_CHILD_MODES = ['none', 'same', 'different'] as const
export type ImportOptionChildMode = (typeof IMPORT_OPTION_CHILD_MODES)[number]
export const IMPORT_OPTION_ACCEPT_MODES = ['any', 'leaf_only'] as const
export type ImportOptionAcceptMode = (typeof IMPORT_OPTION_ACCEPT_MODES)[number]

export type ImportUploadOption = {
  id: ItemID
  name: string
  steps: BulkTagStep[]
  position: ImportWhiteboardPosition | null
  child_mode: ImportOptionChildMode
  child_depth: number
  child_steps: BulkTagStep[]
  accept_mode: ImportOptionAcceptMode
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
}

export function defaultImportOptionRuleSettings(): ImportOptionRuleSettings {
  return { ...defaultImportOptionChildSettings(), accept_mode: 'any' }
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

export function serializeImportOptionSteps(steps: readonly BulkTagStep[]): string {
  return JSON.stringify(steps)
}

export function parseImportOptionSteps(value: unknown): BulkTagStep[] | null {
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

  const steps: BulkTagStep[] = []
  for (const candidate of parsed) {
    if (!isRecord(candidate) || typeof candidate.id !== 'number') {
      return null
    }
    if (candidate.kind === 'remove' || candidate.kind === 'append') {
      const tag = parseStoredTag(candidate.tag)
      if (tag === null) {
        return null
      }
      steps.push({ id: candidate.id, kind: candidate.kind, tag })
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
      steps.push({
        id: candidate.id,
        kind: 'replace',
        from,
        to,
        when_source_missing,
      })
    } else {
      return null
    }
  }
  return steps
}

function parseChildMode(value: unknown): ImportOptionChildMode | null {
  return value === 'none' || value === 'same' || value === 'different' ? value : null
}

function parseAcceptMode(value: unknown): ImportOptionAcceptMode | null {
  return value === 'any' || value === 'leaf_only' ? value : null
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
    }
  }
  if (version !== 2 && version !== IMPORT_OPTION_SCHEMA_VERSION) {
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
    ? 'any'
    : parseAcceptMode(item.attributes[IMPORT_OPTION_ACCEPT_MODE_ATTRIBUTE])
  if (accept_mode === null) {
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
  }
}

export function serializeImportOptionAttributes(
  option: Pick<
    ImportUploadOption,
    'steps' | 'position' | 'child_mode' | 'child_depth' | 'child_steps' | 'accept_mode'
  >,
): Item['attributes'] {
  return {
    version: IMPORT_OPTION_SCHEMA_VERSION,
    [IMPORT_OPTION_STEPS_ATTRIBUTE]: serializeImportOptionSteps(option.steps),
    [IMPORT_OPTION_CHILD_MODE_ATTRIBUTE]: option.child_mode,
    [IMPORT_OPTION_CHILD_DEPTH_ATTRIBUTE]: option.child_depth,
    [IMPORT_OPTION_CHILD_STEPS_ATTRIBUTE]: serializeImportOptionSteps(option.child_steps),
    [IMPORT_OPTION_ACCEPT_MODE_ATTRIBUTE]: option.accept_mode,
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
): readonly BulkTagStep[] | null {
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

export function importOptionAcceptsItem(
  option: Pick<ImportUploadOption, 'accept_mode'>,
  item: Pick<Item, 'children'>,
): boolean {
  return option.accept_mode === 'any' || item.children.length === 0
}

export function importOptionAcceptsDropSource(
  option: Pick<ImportUploadOption, 'accept_mode'>,
  source: { kind: 'file' | 'folder' },
): boolean {
  return option.accept_mode === 'any' || source.kind === 'file'
}

export function getImportOptionTagIds(option: ImportUploadOption): TagID[] {
  return apply_bulk_tag_steps([], option.steps)
}
