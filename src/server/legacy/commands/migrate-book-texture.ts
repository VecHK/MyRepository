/*
 * 将旧版 book_texture 迁移为 v2：
 * - 生成 left/spine/right 或 front/spine/back 的预裁剪 AVIF 资源
 * - 生成 480 缩略图
 * - 保留源图列表、每张源图裁剪参数和书脊参数，供再次编辑
 *
 * 运行前请停止应用服务，避免和运行中的 item pool 写入竞争。
 * 建议先备份整个存储库。
 */
import { getItem, updateItem } from '../core/ItemPool'
import { PoolStorage } from '../repo/storage/init/v2'
import { getPageDirection } from '../../../web/utils/page-direction'
import {
  BOOK_TEXTURE_ATTRIBUTE,
  BOOK_TEXTURE_CONFIG_VERSION,
  BOOK_TEXTURE_SPREAD_SOURCE_COUNT,
  getBookTexture,
  isBookTextureV2,
  type BookDirection,
  type BookCropParams,
  type BookTextureConfigV2,
  type LegacyBookTextureConfig,
} from '../../../shared/book-texture'
import {
  generateBookTexture,
  type BookTextureSourceInput,
  type GenerateBookTextureResult,
} from '../../utils/generate-book-texture'
import programStart from '../init/program-start'

const { repo } = await programStart()

function legacyDirection(
  item: Parameters<typeof getPageDirection>[0],
  config: LegacyBookTextureConfig,
): BookDirection {
  const page_direction = getPageDirection(item)
  if (page_direction !== null) {
    return page_direction
  }
  const raw = item.attributes[BOOK_TEXTURE_ATTRIBUTE]
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (
      parsed !== null &&
      typeof parsed === 'object' &&
      (parsed as { direction?: unknown }).direction === 'ltr'
    ) {
      return 'ltr'
    }
  } catch {
    // 忽略旧字段损坏，使用 rtl
  }
  return 'rtl'
}

function full_crop(): BookTextureSourceInput['crop'] {
  return { x: 0, y: 0, width: 1, height: 1 }
}

function legacySources(
  config: LegacyBookTextureConfig,
): BookTextureSourceInput[] {
  if (config.mode === 'no-spine') {
    return [
      { file_id: config.front_file_id, crop: full_crop() },
      ...(config.back_file_id === null
        ? []
        : [{ file_id: config.back_file_id, crop: full_crop() }]),
    ]
  }
  const file_ids = config.source_file_ids.length > 0
    ? config.source_file_ids
    : [config.composite_file_id]
  return file_ids.map(file_id => ({ file_id, crop: full_crop() }))
}

function legacyCrop(config: LegacyBookTextureConfig): BookCropParams | undefined {
  if (config.mode === 'no-spine') {
    return undefined
  }
  return {
    center_x: config.center_x,
    spine_width: config.spine_width,
    face_width: config.face_width,
  }
}

function configFromResult(
  result: GenerateBookTextureResult,
  crop: BookCropParams | undefined,
): BookTextureConfigV2 {
  if (result.mode === 'no-spine' || result.mode === 'custom-spine') {
    if (result.assets.kind === 'single') {
      if (result.sources.length !== 1) {
        throw new Error('no-spine single result source count is not 1')
      }
      return {
        version: BOOK_TEXTURE_CONFIG_VERSION,
        mode: 'no-spine',
        sources: [result.sources[0]],
        assets: {
          kind: 'single',
          faces: { front: result.assets.faces.front },
          thumbs: { front: result.assets.thumbs.front },
        },
      }
    }
    if (result.sources.length !== BOOK_TEXTURE_SPREAD_SOURCE_COUNT) {
      throw new Error('no-spine spread result source count is not 2')
    }
    return {
      version: BOOK_TEXTURE_CONFIG_VERSION,
      mode: 'no-spine',
      sources: [result.sources[0], result.sources[1]],
      assets: {
        kind: 'spread',
        faces: result.assets.faces,
        thumbs: result.assets.thumbs,
      },
    }
  }
  if (crop === undefined) {
    throw new Error('migration crop is missing')
  }
  if (result.mode === 'spine-no-back') {
    return {
      version: BOOK_TEXTURE_CONFIG_VERSION,
      mode: 'spine-no-back',
      sources: result.sources,
      crop,
      assets: result.assets,
      back_missing: true,
    }
  }
  return {
    version: BOOK_TEXTURE_CONFIG_VERSION,
    mode: 'complete',
    sources: result.sources,
    crop,
    assets: result.assets,
  }
}

let pool = repo.itempool_op[0]()
const items = [...pool.map.values()]
let migrated = 0
let failed = 0
const changed_ids: number[] = []

for (const item of items) {
  const config = getBookTexture(item)
  if (config === null || isBookTextureV2(config)) {
    continue
  }
  if (config.mode !== 'no-spine' && config.source_file_ids.length === 0) {
    console.warn(`item(${item.id}) source_file_ids 为空，使用 composite 作为唯一源图`)
  }

  try {
    const direction = legacyDirection(item, config)
    console.log(`migrate book texture item(${item.id}) ${config.mode}`)
    const result = await generateBookTexture({
      getFilePath: file_id => repo.file_pool.getFilePath(file_id),
      requestFileNumber: () => repo.file_pool.requestFileNumber(),
      saveFile: (file_id, buffer) => repo.file_pool.saveFile(file_id, buffer),
    }, {
      mode: config.mode,
      direction,
      sources: legacySources(config),
      crop: legacyCrop(config),
    })

    const next_config = configFromResult(result, legacyCrop(config))
    const attributes = {
      ...item.attributes,
      page_direction: direction,
      [BOOK_TEXTURE_ATTRIBUTE]: next_config,
    }
    pool = updateItem(pool, item.id, { attributes })
    changed_ids.push(item.id)
    migrated += 1
  } catch (error) {
    failed += 1
    console.error(`migrate book texture item(${item.id}) failed`, error)
  }
}

if (changed_ids.length > 0) {
  const storage = PoolStorage(repo.config.storage_path)
  for (const id of changed_ids) {
    await storage.item.driver.update(getItem(pool, id))
  }
}
console.log(`book texture migration done: migrated=${migrated}, failed=${failed}`)
