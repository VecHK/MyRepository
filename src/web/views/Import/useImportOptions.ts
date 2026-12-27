import { useCallback, useEffect, useState } from 'react'

import { parseRawItem, parseRawItems } from '../../../shared/item'
import type { Item, Item_raw } from '../../../shared/item'
import { requestAction } from 'web/api/action'

import { type BulkTagStep } from '../../../shared/bulk-transform-steps'
import {
  IMPORT_OPTIONS_TAG_NAME,
  isCurrentImportOptionSchema,
  parseImportUploadOption,
  serializeImportOptionAttributes,
  type ImportOptionChildSettings,
  type ImportUploadOption,
} from './import-option-data'
import {
  defaultImportWhiteboardPosition,
  type ImportWhiteboardPosition,
} from './import-whiteboard-data'

const OPTION_LIST_LIMIT = 1000

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function useImportOptions() {
  const [options, setOptions] = useState<ImportUploadOption[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const tag = await requestAction('getTagByName', IMPORT_OPTIONS_TAG_NAME)
      if (tag === null) {
        setOptions([])
        return
      }
      const raw_items = await requestAction('listingItemAdvanced', {
        filter_groups: [{
          invert: false,
          logic: 'and',
          rules: [{
            input: tag.id,
            logic: 'and',
            invert: false,
            name: 'has_tag',
          }],
        }],
        sort_by: 'id',
        desc: false,
        limit: OPTION_LIST_LIMIT,
      })
      const raw_option_items = parseRawItems(raw_items as any as Item_raw[])
      const parsed = raw_option_items.map(parseImportUploadOption)
      if (parsed.some(option => option === null)) {
        setError('有上传选项配置损坏，已忽略')
      }
      const loaded = parsed.filter((option): option is ImportUploadOption => option !== null)
      const raw_by_id = new Map(
        raw_option_items.map(item => [Number(item.id), item]),
      )
      let fallback_count = 0
      for (let index = 0; index < loaded.length; index += 1) {
        const option = loaded[index]
        const raw_item = raw_by_id.get(Number(option.id))
        const needs_schema_migration = raw_item !== undefined
          && !isCurrentImportOptionSchema(raw_item.attributes)
        if (option.position !== null && !needs_schema_migration) {
          continue
        }
        let next_option = option
        if (option.position === null) {
          const position = defaultImportWhiteboardPosition(loaded.length + fallback_count)
          fallback_count += 1
          next_option = { ...option, position }
        }
        try {
          await requestAction('updateItem', {
            id: option.id,
            data: {
              attributes: serializeImportOptionAttributes(next_option),
            },
          })
          loaded[index] = next_option
        } catch (migration_error) {
          console.warn('升级上传选项结构失败', migration_error)
        }
      }
      setOptions(loaded)
    } catch (load_error) {
      console.error('加载上传选项失败', load_error)
      setOptions([])
      setError(`加载上传选项失败：${errorMessage(load_error)}`)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  const createOption = useCallback(async (
    name: string,
    steps: BulkTagStep[],
    position: ImportWhiteboardPosition,
    child: ImportOptionChildSettings,
  ): Promise<ImportUploadOption> => {
    const tag = await requestAction(
      'getTagIfNoexistsWillCreateIt',
      IMPORT_OPTIONS_TAG_NAME,
    )
    const raw_item = await requestAction('addItem', {
      role: 'entity',
      kind: 'import-option',
      title: name,
      tags: [tag.id],
      attributes: serializeImportOptionAttributes({ steps, position, ...child }),
      release_date: null,
    })
    const option = parseImportUploadOption(parseRawItem(raw_item as any as Item_raw))
    if (option === null) {
      throw new Error('创建的上传选项无效')
    }
    setOptions(current => [...current, option].sort((a, b) => Number(a.id) - Number(b.id)))
    return option
  }, [])

  const updateOption = useCallback(async (
    option: ImportUploadOption,
    name: string,
    steps: BulkTagStep[],
    child: ImportOptionChildSettings,
  ): Promise<ImportUploadOption> => {
    await requestAction('updateItem', {
      id: option.id,
      data: {
        title: name,
        attributes: serializeImportOptionAttributes({
          steps,
          position: option.position,
          ...child,
        }),
      },
    })
    const next: ImportUploadOption = { ...option, name, steps, ...child }
    setOptions(current => current.map(item => item.id === next.id ? next : item))
    return next
  }, [])

  const setOptionPosition = useCallback(async (
    option: ImportUploadOption,
    position: ImportWhiteboardPosition,
  ): Promise<ImportUploadOption> => {
    const next = { ...option, position }
    setOptions(current => current.map(item => item.id === next.id ? next : item))
    try {
      await requestAction('updateItem', {
        id: option.id,
        data: {
          attributes: serializeImportOptionAttributes({ ...option, position }),
        },
      })
    } catch (error) {
      setOptions(current => current.map(item => item.id === option.id ? option : item))
      throw error
    }
    return next
  }, [])

  const deleteOption = useCallback(async (option: ImportUploadOption) => {
    await requestAction('deleteItem', option.id)
    setOptions(current => current.filter(item => item.id !== option.id))
  }, [])

  return {
    options,
    loading,
    error,
    reload,
    createOption,
    updateOption,
    setOptionPosition,
    deleteOption,
  }
}
