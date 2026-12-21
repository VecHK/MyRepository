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
const IMPORT_OPTION_STEPS_ATTRIBUTE = 'steps'

export type ImportUploadOption = {
  id: ItemID
  name: string
  steps: BulkTagStep[]
  position: ImportWhiteboardPosition | null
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

export function parseImportUploadOption(item: Item): ImportUploadOption | null {
  const name = item.title.trim()
  if (name.length === 0) {
    return null
  }
  const steps = parseImportOptionSteps(item.attributes[IMPORT_OPTION_STEPS_ATTRIBUTE])
  if (steps === null) {
    return null
  }
  return {
    id: item.id,
    name,
    steps,
    position: parseImportWhiteboardPosition(item.attributes),
  }
}

export function serializeImportOptionAttributes(
  steps: readonly BulkTagStep[],
  position: ImportWhiteboardPosition | null,
): Item['attributes'] {
  return {
    [IMPORT_OPTION_STEPS_ATTRIBUTE]: serializeImportOptionSteps(steps),
    ...(position === null ? {} : {
      [IMPORT_WHITEBOARD_ATTRIBUTE]: { x: position.x, y: position.y },
    }),
  }
}

export function getImportOptionTagIds(option: ImportUploadOption): TagID[] {
  return apply_bulk_tag_steps([], option.steps)
}
