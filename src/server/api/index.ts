import fs from 'fs'
import Koa from 'koa'
import path from 'path'

import Router from '@koa/router'
import cors from '@koa/cors'
import { koaBody } from 'koa-body'
import { bodyParser } from '@koa/bodyparser'

import { RepositoryInstance } from '../init/repository'

import { FilterGroup, FilterRule, ItemFilterCond, ItemIndexedField, addItem, deleteItem, deleteItemRecursive, getItem, getItemWithChildrenIDs, idList2Items, listingItemAdvanced, listingItemSimple, select, updateItem, updateItemInLock } from '../core/ItemPool'
import { ItemJSONForm, Item, ItemID, Item_raw } from '../core/Item'
import { FileID, constructFileID } from '../core/File'
import { TagForm, Tag, TagID } from '../core/Tag'
import { UpdateTagForm, getTag, getTagIdByName, idList2Tags, newTag, searchTag, tagnameHasDuplicate, updateTag } from '../core/TagPool'
import { compileFilterGroups } from '../core/filter-groups'
import { DEFAULT_THUMBNAIL_SIZE } from '../../shared/image-constants'
import {
  bulk_transform_would_change,
  type BulkTagStep,
} from '../../shared/bulk-transform-steps'
import { TAG_SEARCH_PAGE_SIZE, getQuickTagList, searchTagPage as search_tag_page } from '../core/quick-tags'
import { generateThumb, getImageDimession } from '../utils/generate-image'
import {
  generateBookTexture as generateBookTextureAssets,
  type BookTextureSourceInput,
} from '../utils/generate-book-texture'
import type { BookCropParams, BookDirection } from '../../shared/book-texture'
import pathExists, { initDirectorySync, prepareWriteDirectory } from '../utils/directory'
import { deleteTagAndUpdateItems } from '../core/Pool'
import { delete_items_recursive_with_file_cleanup } from '../repo/batch-delete-cleanup'

function backFail(
  ctx: Koa.ParameterizedContext<Koa.DefaultState, Koa.DefaultContext, any>,
  status: number,
  message: string,
) {
  return backData(ctx, { message }, status)
}

function backData(
  ctx: Koa.ParameterizedContext<Koa.DefaultState, Koa.DefaultContext, any>,
  body: any,
  status: number = 200
) {
  Object.assign(ctx, { status, body: JSON.stringify(body) })
}

function filePathFor(repo_inst: RepositoryInstance, file_id: string): string | null {
  try {
    const file_path = path.resolve(repo_inst.file_pool.getFilePath(file_id as FileID))
    const root = path.resolve(repo_inst.file_pool.filepool_path)
    if (file_path !== root && !file_path.startsWith(`${root}${path.sep}`)) {
      return null
    }
    return file_path
  } catch {
    return null
  }
}

async function sendFile(
  ctx: Koa.ParameterizedContext<Koa.DefaultState, Koa.DefaultContext, any>,
  file_path: string,
  cache: boolean,
) {
  const stat = await fs.promises.stat(file_path).catch(() => null)
  if (stat === null || !stat.isFile()) {
    ctx.throw(404)
  }
  if (cache) {
    ctx.set('Cache-Control', 'public, max-age=31536000, immutable')
  }
  ctx.set('Content-Length', String(stat.size))
  ctx.type = path.extname(file_path)
  ctx.body = fs.createReadStream(file_path)
}

function singleUploadRouter(
  repo_inst: RepositoryInstance
) {
  const router = new Router()

  const upload_temp_dir = path.join(
    repo_inst.file_pool.filepool_path,
    '../',
    './uploadtemp'
  )

  initDirectorySync(upload_temp_dir)
  const files = fs.readdirSync(upload_temp_dir)
  for (const file of files) {
    fs.unlinkSync(path.join(upload_temp_dir, file))
  }

  const singleFileUpload = koaBody({
    multipart: true,
    formidable: {
      maxFileSize: Infinity,
      multiples: false,
      maxFiles: 1,
      maxFields: 1,
      allowEmptyFiles: false,
      keepExtensions: true,
      uploadDir: upload_temp_dir,
      filter: part => part.name === 'file'
    },
  })

  function detectSingleFile(
    ctx: Koa.ParameterizedContext<Koa.DefaultState, Koa.DefaultContext & Router.RouterParamContext<Koa.DefaultState, Koa.DefaultContext>, any>
  ) {
    const { files } = ctx.request
    if (files === undefined) {
      throw new Error('upload failure, ctx.request.files === undefined')
    }
    if (Object.keys(files).length > 1) {
      throw new Error('upload failure, only require \'file\' fieldname')
    }

    const file = files['file']
    if (file === undefined) {
      throw new Error('upload failure, require \'file\' fieldname')
    } else if (Array.isArray(file)) {
      throw new Error('upload failure, require single upload')
    }

    return file
  }

  router.post('file/:file_id', singleFileUpload, async ctx => {
    const file = detectSingleFile(ctx)
    const { file_id } = ctx.params
    if ((typeof file_id === 'string') && file_id.length) {
      if (await repo_inst.file_pool.fileExists(file_id as FileID)) {
        const source_file_path = repo_inst.file_pool.getFilePath(file_id as FileID)
        await fs.promises.unlink(source_file_path)
        await fs.promises.rename(file.filepath, source_file_path)
        return backData(ctx, file_id, 200)
      } else {
        await fs.promises.unlink(file.filepath)
        return backFail(ctx, 400, `file(id=${file_id}) not found`)
      }
    } else {
      await fs.promises.unlink(file.filepath)
      return backFail(ctx, 400, 'illegal file_id')
    }
  })

  router.post('file', singleFileUpload, async (ctx) => {
    const uploaded = detectSingleFile(ctx)

    const f_num = await repo_inst.file_pool.requestFileNumber()
    const f_id_extname = path.extname(uploaded.originalFilename || '').replace('.', '')

    const file_id = constructFileID(f_num, f_id_extname)

    const new_file_write_path = repo_inst.file_pool.getFilePath(file_id)
    await prepareWriteDirectory(new_file_write_path)

    await fs.promises.rename(uploaded.filepath, new_file_write_path)

    return backData(ctx, file_id, 200)
  })

  router.delete('file/:file_id', async ctx => {
    const { file_id } = ctx.params
    if ( typeof file_id === 'string' ) {
      const file_path = repo_inst.file_pool.getFilePath(file_id as FileID)
      if (await pathExists(file_path)) {
        await fs.promises.unlink(file_path)
        backData(ctx, { message: 'done' }, 200)
      } else {
        backFail(ctx, 404, `file not found(file_id=${file_id})`)
      }
    } else {
      backFail(ctx, 400, 'require file_id')
    }
  })

  router.get('files/:file_id', async ctx => {
    const { file_id } = ctx.params
    if (typeof file_id !== 'string' || file_id.length === 0) {
      ctx.throw(400)
    }
    const file_path = filePathFor(repo_inst, file_id)
    if (file_path === null) {
      ctx.throw(404)
      return
    }
    await sendFile(ctx, file_path, true)
  })

  router.get('readfile/:file_id', async ctx => {
    const { file_id } = ctx.params
    if (typeof file_id !== 'string' || file_id.length === 0) {
      ctx.throw(400)
    }
    const file_path = filePathFor(repo_inst, file_id)
    if (file_path === null) {
      ctx.throw(404)
      return
    }
    await sendFile(ctx, file_path, false)
  })

  return router
}

export function createApi(
  repo_inst: RepositoryInstance
) {
  const app = new Koa()
  const router = new Router()

  app.use(cors({
    // allowMethods: `GET,HEAD,PUT,POST,DELETE,PATCH,OPTIONS`
  }))

  const upload_router = singleUploadRouter(repo_inst)
  router.use('/', upload_router.routes(), upload_router.allowedMethods())

  app.use(bodyParser())

  router.post('/action', async (ctx) => {
    if (
      (typeof ctx.request.body === 'object') &&
      ctx.request.body !== null
    ) {
      const action_name = ctx.request.body.action
      if (repo_inst.file_cleanup_state.active) {
        backFail(ctx, 423, 'repository is cleaning deleted files')
        return
      }
      if (
        repo_inst.item_lock_state.item_pool_snapshot !== null &&
        action_name !== 'updateInLock' &&
        action_name !== 'unlock' &&
        action_name !== 'getItems'
      ) {
        backFail(ctx, 423, 'repository is locked')
        return
      }
      const actions = ActionRoute(
        repo_inst,
        // partial(backData, [ctx]),
        // partial(backFail, [ctx])
      )
      const act = actions[action_name]
      if (typeof act === 'function') {
        backData(
          ctx,
          await act(ctx.request.body.payload)
        )
      } else {
        backFail(ctx, 400, `unknown ACTION: ${action_name}`)
      }
    }
  })

  app.use(router.routes())
  app.use(router.allowedMethods())

  return app
}

export type ActionRouteTable = ReturnType<typeof ActionRoute>

type ParamType<T> = T extends (arg: infer P) => any ? P : T

export type ActionName = keyof ActionRouteTable
export type ActionPayload<N extends ActionName> = ParamType<ActionRouteTable[N]>

export type FileID2PathResult =
  | { result: 'done'; file_id: FileID; path: string }
  | { result: 'failure'; cause: string }

function TagActionRoute(
  {
    tagpool_op: [ tagPool, tagOp, setTagPool ],
    itempool_op: [ itemPool, itemOp, setItemPool ]
  }: RepositoryInstance
) {
  return {
    newTag(form: TagForm): Tag {
      return tagOp(newTag, form)
    },

    deleteTag(payload: { tag_id: TagID }): { message: 'done' } {
      const [ next_tag_pool, next_item_pool ] = deleteTagAndUpdateItems(
        tagPool(), itemPool(), payload.tag_id
      )
      tagOp(() => next_tag_pool)
      itemOp(() => next_item_pool)
      return { message: 'done' }
    },

    getTag(payload: { tag_id: TagID }) {
      return getTag(tagPool(), payload.tag_id)
    },

    tagnameHasDuplicate(tagname_list: string[]): boolean[] {
      return tagname_list.map((tagname) => {
        return tagnameHasDuplicate(tagPool(), tagname)
      })
    },

    getTagByName(tagname: string) {
      const tagid = getTagIdByName(tagPool(), tagname)
      if (tagid === undefined) {
        return null
      } else {
        return getTag(tagPool(), tagid)
      }
    },

    getTagIfNoexistsWillCreateIt(tagname: string): Tag {
      const exists = tagnameHasDuplicate(tagPool(), tagname)
      if (exists) {
        const tagid = getTagIdByName(tagPool(), tagname) as TagID
        return getTag(tagPool(), tagid)
      } else {
        const new_tag = tagOp(newTag, { name: tagname, attributes: {} })
        return new_tag
      }
    },

    updateTag(payload: { id: TagID; data: UpdateTagForm }): { message: 'done' } {
      tagOp(updateTag, payload.id, payload.data)
      return { message: 'done' }
    },

    searchTag(find_tag_name: string) {
      return idList2Tags(tagPool(), searchTag(tagPool(), find_tag_name))
    },

    searchTagPage(payload: { query: string, offset: number, limit: number }) {
      const query = typeof payload?.query === 'string' ? payload.query : ''
      const offset = (
        Number.isInteger(payload?.offset) && payload.offset >= 0
      ) ? payload.offset : 0
      const limit = (
        Number.isInteger(payload?.limit) && payload.limit > 0
      ) ? Math.min(payload.limit, TAG_SEARCH_PAGE_SIZE) : TAG_SEARCH_PAGE_SIZE
      return search_tag_page(tagPool(), query, offset, limit)
    },

    getQuickTags() {
      return getQuickTagList(tagPool())
    },

    getServerStatus(): { tag_count: number; item_count: number } {
      return {
        tag_count: tagPool().map.size,
        item_count: itemPool().map.size,
      }
    },
  }
}

function ItemActionRoute(
  {
    tagpool_op: [ tagPool, tagOp, setTagPool ],
    itempool_op: [ itemPool, itemOp, setItemPool, syncFullDiff ],
    item_lock_state,
  }: RepositoryInstance
) {
  return {
    addItem(payload: ItemJSONForm) {
      return itemOp(addItem, payload)
    },

    getItem(payload: { item_id: ItemID }) {
      return getItem(itemPool(), payload.item_id)
    },

    getItems(ids: ItemID[]) {
      return ids.map(id => {
        return getItem(itemPool(), id)
      })
    },

    deleteItem(will_del_id: ItemID): { message: 'done' } {
      itemOp(deleteItem, will_del_id)
      return { message: 'done' }
    },

    deleteItemRecursive(will_del_id: ItemID): {
      message: 'done'
      deleted_ids: ItemID[]
    } {
      const deleted_ids = getItemWithChildrenIDs(itemPool(), will_del_id)
      itemOp(deleteItemRecursive, will_del_id)
      return { message: 'done', deleted_ids }
    },

    filterList({ ids, filter_groups }: {
      ids: ItemID[],
      filter_groups: FilterGroup[]
    }): Item[] {
      const compiled_groups = compileFilterGroups(filter_groups, tagPool())
      return (
        idList2Items(itemPool(), ids).filter(
          ( compiled_groups.length === 0 ) ?
          (() => true) : ItemFilterCond(compiled_groups)
        )
      )
    },

    listing(payload: {
      sort_by?: ItemIndexedField
      after_id?: ItemID
      desc?: boolean
      limit: number
      filter_rules: FilterRule[]
    }) {
      return idList2Items(
        itemPool(),
        listingItemSimple(
          itemPool(),
          payload.sort_by ? payload.sort_by : 'id',
          payload.after_id,
          payload.limit,
          Boolean(payload.desc),
          payload.filter_rules
        )
      )
    },

    listingItemAdvanced(payload: {
      sort_by?: ItemIndexedField
      after_id?: ItemID
      desc?: boolean
      limit: number
      filter_groups: FilterGroup[]
    }) {
      const prepost_groups = compileFilterGroups(payload.filter_groups, tagPool())

      return idList2Items(
        itemPool(),
        listingItemAdvanced(
          itemPool(),
          payload.sort_by ? payload.sort_by : 'id',
          payload.after_id,
          payload.limit,
          Boolean(payload.desc),
          prepost_groups
        )
      )
    },

    listingItemAdvancedIds(payload: {
      sort_by?: ItemIndexedField
      after_id?: ItemID
      desc?: boolean
      limit: number
      filter_groups: FilterGroup[]
      steps?: BulkTagStep[]
    }) {
      const prepost_groups = compileFilterGroups(payload.filter_groups, tagPool())
      const steps = payload.steps

      return listingItemAdvanced(
        itemPool(),
        payload.sort_by ? payload.sort_by : 'id',
        payload.after_id,
        payload.limit,
        Boolean(payload.desc),
        prepost_groups,
        steps === undefined
          ? undefined
          : (item: Item) => bulk_transform_would_change(item.tags, steps),
      )
    },

    updateItem(payload: { id: ItemID, data: Partial<ItemJSONForm> }) {
      itemOp(updateItem, payload.id, payload.data)
      return { message: 'done' }
    },

    lock(): { message: 'done' } {
      if (item_lock_state.item_pool_snapshot !== null) {
        throw new Error('repository is already locked')
      }
      item_lock_state.item_pool_snapshot = itemPool()
      return { message: 'done' }
    },

    updateInLock(payload: { id: ItemID, data: Partial<ItemJSONForm> }) {
      if (item_lock_state.item_pool_snapshot === null) {
        throw new Error('repository is not locked')
      }
      setItemPool(updateItemInLock(itemPool(), payload.id, payload.data))
      return { message: 'done' }
    },

    unlock(): { message: 'done' } {
      const snapshot = item_lock_state.item_pool_snapshot
      if (snapshot === null) {
        throw new Error('repository is not locked')
      }
      syncFullDiff(snapshot)
      item_lock_state.item_pool_snapshot = null
      return { message: 'done' }
    },
  }
}

function ActionRoute(
  repo: RepositoryInstance,
  // backData: (body: any, status?: number) => void,
  // backFail: (status: number, message: string) => void,
) {
  return {
    ...ItemActionRoute(repo),

    ...TagActionRoute(repo),

    deleteItemsRecursiveWithFileCleanup(payload: { root_ids: ItemID[] }) {
      return delete_items_recursive_with_file_cleanup(repo, payload.root_ids)
    },

    save(): { message: 'done' } {
      throw new Error('save action is deprecated.')
    },

    imageDimession(file_id: FileID) {
      const image_path = repo.file_pool.getFilePath(file_id)
      return getImageDimession(image_path)
    },

    async fileid2path(payload: FileID[]): Promise<FileID2PathResult[]> {
      if (!Array.isArray(payload)) throw new Error('fileid2path 需要 FileID 数组')
      return Promise.all(payload.map(async file_id => {
        try {
          if (typeof file_id !== 'string' || file_id.length === 0) {
            throw new Error('FileID 非法')
          }
          const file_path = filePathFor(repo, file_id)
          if (file_path === null) throw new Error('文件不在文件池内或 FileID 非法')
          const stat = await fs.promises.stat(file_path).catch(() => null)
          if (stat === null || !stat.isFile()) throw new Error('文件不存在')
          return { result: 'done' as const, file_id, path: file_path }
        } catch (error) {
          return {
            result: 'failure' as const,
            cause: `FileID[${String(file_id)}]: ${error instanceof Error ? error.message : String(error)}`,
          }
        }
      }))
    },

    async generateBookTexture(payload: {
      mode: 'complete' | 'spine-no-back' | 'no-spine'
      direction: BookDirection
      sources: BookTextureSourceInput[]
      crop?: BookCropParams
    }) {
      if (!Array.isArray(payload.sources) || payload.sources.length === 0) {
        throw new Error('至少需要一张图片')
      }
      if (
        payload.direction !== 'rtl' &&
        payload.direction !== 'ltr'
      ) {
        throw new Error('阅读方向无效')
      }
      if (
        payload.mode !== 'complete' &&
        payload.mode !== 'spine-no-back' &&
        payload.mode !== 'no-spine'
      ) {
        throw new Error('图书贴图模式无效')
      }
      return generateBookTextureAssets({
        getFilePath: file_id => repo.file_pool.getFilePath(file_id),
        requestFileNumber: () => repo.file_pool.requestFileNumber(),
        saveFile: (file_id, buffer) => repo.file_pool.saveFile(file_id, buffer),
      }, payload)
    },

    async generateThumb(payload: {
      file_id: FileID
      thumb_size?: number
    }) {
      const { file_id, thumb_size = DEFAULT_THUMBNAIL_SIZE } = payload
      console.log(`generateThumb: ${file_id}`)
      const source_image_path = repo.file_pool.getFilePath(file_id)
      const thumb_file_id_P = repo.file_pool.requestFileNumber()
      if (await repo.file_pool.fileExists(file_id)) {
        const thumb_fid = `${await thumb_file_id_P}.avif` as FileID
        const thumb_image_path = repo.file_pool.getFilePath(thumb_fid)
        await prepareWriteDirectory(thumb_image_path)
        await generateThumb({
          source_image_path,
          thumb_image_path,
          thumb_size,
        })
        return {
          id: thumb_fid,
          dimession: await getImageDimession(thumb_image_path)
        }
      } else {
        throw new Error(`缩略图生成失败，FileID[${file_id}]不存在`)
      }
    },
  } as const
}
