/* eslint-disable react-hooks/rules-of-hooks */
import cp, { exec } from 'child_process'
import path from 'path'
import { fileURLToPath } from 'url'
import { promisify } from 'util'
import { ActionName, ActionPayload, ActionRouteTable } from './src/server/api'
import readline from 'readline'
import fs from 'fs'
import { Item, ItemForm, itemID, ItemJSONForm } from './src/server/core/Item'
import { checkDirectory } from './src/server/utils/directory'
import { FileID } from './src/server/core/File'
import { Tag } from './src/server/core/Tag'

import { myConfirm, processingStatus } from './src/server/utils/cli'
import moment from 'moment'
import sharp from 'sharp'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const server_api_url = 'http://10.0.0.6:44998'

const work_dir = '/Volumes/10.0.0.6/mm'
// const work_dir = '/Volumes/10.0.0.3/will_upload_manga'
// const work_dir = '/Volumes/10.0.0.3/manga/_日文漫画'
// const work_dir = '/Volumes/10.0.0.7/manga/'
// const gallery_extra_tags: string[] = ['info/need tag details']
const __gallery_extra_tags: string[] = []
const __picture_extra_tags: string[] = [
  // 'mac-old-erobook'
  // 'source/ShareWeiboApp'
]
const __processing_tagname = `processing/collect-${Date.now()}`
const __GALLERY_CONCURRENT_LIMIT = 1
const __PICTURE_CONCURRENT_LIMIT = 20

// import './test.tsx'
main()

// http://10.0.0.4:44998/files/231144.webp
import nodeFetch from 'node-fetch'
import { pipeline, Stream } from 'node:stream'
import { PassThrough } from 'stream'
import NodeFormData from 'form-data'
import { sizeNormalize } from './src/server/utils/generate-image'
import { concurrentMap } from 'vait/legacy'
import { Timer, timeout } from 'vait'
// import got from 'got'

// localGenerateThumbAndUpload(`231144.webp` as FileID).then(result => {
//   console.log('result', result)
// })

// main()

type ProcessPictureErrorType = 'SHA256_FAILURE' | 'DELETEFAILURE' |'GENERATEFAILURE'
class ProcessPictureError extends Error {
  type: ProcessPictureErrorType
  constructor(type: ProcessPictureErrorType, msg: string, opts?: ErrorOptions) {
    super(msg, opts)
    this.type = type
  }
}

async function requestDeleteFile(file_id: FileID) {
  try {
    const response = await fetch(`${server_api_url}/file/${file_id}`, {
      method: 'delete'
    })
    return await response.json()
  } catch (cause) {
    throw new ProcessPictureError(
      'DELETEFAILURE',
      `delete file failure(f_id=${file_id})`,
      { cause }
    )
  }
}

async function downloadFile(file_id: FileID) {
  const response = await fetch(`${server_api_url}/files/${file_id}`)
  return Buffer.from(await response.arrayBuffer())
}

async function bufferSha256(buf: Buffer) {
  // hash the message
  const hashBuffer = await crypto.subtle.digest('SHA-256', new Uint8Array(buf))

  // convert ArrayBuffer to Array
  const hashArray = Array.from(new Uint8Array(hashBuffer))

  // convert bytes to hex string
  const hashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('')
  return hashHex
}

function useLocal() {
  return Math.round(Math.random()) === 0
}

async function localGenerateThumbAndUploadBuffer(buf: Buffer) {
  const thumb_size = 300
  const sharpInst = sharp(buf)
    .rotate()
    .flatten({ background: '#FFFFFF' })
    .resize(thumb_size, null, { withoutEnlargement: true })
    .avif({
      quality: 40,
      effort: 8,
    })

  const thumb_file_id = await uploadFile(
    await sharpInst.toBuffer(),
    `${crypto.randomUUID()}.avif`
  )

  return {
    id: thumb_file_id,
    dimession: sizeNormalize(await sharpInst.metadata())
  }
}

async function localGenerateThumbAndUpload(file_id: FileID) {
  const thumb_size = 300

  const response = await nodeFetch(`${server_api_url}/files/${file_id}`)
  if (!response.ok) throw new Error(`unexpected response ${response.statusText}`)

  const streamPipeline = promisify(pipeline)

  if (response.body === null) throw new Error('response.body is null')

  const pass = new PassThrough

  const sharpInst = sharp()
    .rotate()
    .flatten({ background: '#FFFFFF' })
    .resize(thumb_size, null, { withoutEnlargement: true })
    .avif({
      quality: 40,
      effort: 8,
    })

  await streamPipeline(
    response.body,
    sharpInst,
    pass
  )

  const form = new NodeFormData()
  form.append('file', pass, {
    filename: 'thumb.avif'
  })

  const request = await nodeFetch(`${server_api_url}/file`, {
    method: 'POST',
    body: form
  })

  const thumb_file_id = (await request.json()) as FileID

  return {
    id: thumb_file_id,
    dimession: sizeNormalize(await sharpInst.metadata())
  }
}

async function readFileTags(filepath: string): Promise<string[]> {
  // console.log(`tag -l "${filepath}" --no-name`)
  const { stdout } = await promisify(exec)(`tag -l "${filepath}" --no-name`)
  if (stdout.length === 0) {
    // console.warn('getFileTags warning stdout.length === 0')
    return []
  } else {
    return stdout
      .split(',')
      .map(tag => tag.replace('\n', ''))
      .map(tag => {
        if (tag === 'doujinshi') {
          return 'type/doujinshi'
        } else if (tag === 'manga') {
          return 'type/manga'
        } else if (tag === 'will read') {
          return 'status/will read'
        } else if (tag === 'artistcg') {
          return 'type/artistcg'
        } else {
          return tag
            .replace(':', '/')
            .trim()
            .replace('\r', '')
            .replace('\n', '')
        }
      })
  }
}

class RequestActionError extends Error {
  constructor(action: string, options?: ErrorOptions | undefined) {
    super(`requestAction[${action}] failure`, options)
  }
}

async function requestAction<N extends ActionName>(
  action: N,
  payload: ActionPayload<N>,
) {
  type D = Awaited<ReturnType<ActionRouteTable[N]>>

  try {
    const controller = new AbortController()
    const timer = Timer(Date.now, () => controller.abort())
    timer.reset(5 * 60_000)

    try {
      const res = await fetch(`${server_api_url}/action`, {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({ action, payload }),
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json'
        },
      })

      const data: D = await res.json()
      return data
    } finally {
      timer.cancel()
    }
  } catch (cause) {
    throw new RequestActionError(action, { cause })
  }
}

async function uploadFile(
  buf: Buffer,
  filename: string,
  type: string = 'unknown'
): Promise<FileID> {
  const form_data = new FormData()
  // const fbuf = Buffer.from('string')
  // const arrayBuffer = await file.arrayBuffer()
  const blob = new Blob([new Uint8Array(buf)], {type })
  form_data.append('file', blob, `${Date.now()}-${filename}`)

  const res = await fetch(`${server_api_url}/file`, {
    method: 'POST',
    body: form_data,
  })
  if (res.status !== 200) {
    throw new Error(`upload(filename=${filename.trim()}) failure: status is not 200`)
  } else {
    return await res.json()
  }
}

async function collectChildDirectorys(dir: string) {
  const dirs: string[] = []
  const dir_childs = fs.readdirSync(dir)
  for (const child of dir_childs) {
    const child_path = path.join(dir, child)
    if ('dir' === (await checkDirectory(child_path))) {
      dirs.push(child_path)
    }
  }
  return dirs
}

async function collectChildFiles(dir: string) {
  const found_files: string[] = []
  const child_files = fs.readdirSync(dir)
  for (const child_file of child_files) {
    const child_file_path = path.join(dir, child_file)
    const res = await checkDirectory(child_file_path)
    if ('is_not_dir' === res) {
      found_files.push(child_file_path)
    } else if (res === 'dir') {
      throw new Error(`在相册(${dir})中发现子目录`)
    } else {
      throw new Error(`相册文件(${child_file_path})不存在`)
    }
  }
  // console.log('sortFiles(found_files)', sortFiles(found_files).join('\n'))
  return sortFiles(found_files)
}

function sortFiles(filepath_list: string[]): string[] {
  // 创建支持自然排序且不区分大小写的比较器
  const collator = new Intl.Collator(undefined, {
    numeric: true,         // 识别数字进行自然排序
    sensitivity: 'base'    // 忽略大小写差异
  })
  return filepath_list
    .filter(p => !path.basename(p).startsWith('.'))  // 过滤隐藏文件
    .sort((a, b) => {// 自然排序
      return collator.compare(path.basename(a), path.basename(b))
    })
}

async function tagnameListToTags(tagname_list: string[]) {
  tagname_list = [...new Set(tagname_list)]
  const tags: Tag[] = []
  for (const tagname of tagname_list) {
    tags.push(
      await requestAction('getTagIfNoexistsWillCreateIt', tagname)
    )
  }
  return tags
}

async function getFileCreatedDate(filepath: string): Promise<Date> {
  const stat = await fs.promises.stat(filepath)
  const list = [ stat.birthtime, stat.ctime, stat.mtime, stat.atime ]
  const sorted = list.sort((a, b) => {
    return (a < b) ? -1 : 1
  })

  return sorted[0]
}

async function main() {
  const child_paths = await collectChildDirectorys(work_dir)

  const gallery_list = await concurrentMap(100, child_paths, async (gallery_path) => {
    return collectChildFiles(gallery_path).then((picture_paths) => {
      const gallery_name = path.basename(gallery_path).trim()
      console.log(`找到相册: ${gallery_name}`)
      return {
        gallery_name,
        gallery_path,
        picture_paths,
      }
    })
  })

  const total_picture_count = gallery_list.reduce((total, gallery) => {
    return total + gallery.picture_paths.length
  }, 0)

  console.log('------------------------------------------------')
  console.log('__dirname:', __dirname)
  console.log('server_api_url:', server_api_url)
  console.log('work_dir:', work_dir)
  console.log('gallery count:', gallery_list.length)
  console.log('total_picture_count:', total_picture_count)
  console.log('extra_tags:', __gallery_extra_tags)
  console.log('picture_extra_tags:', __picture_extra_tags)
  console.log('processing_tagname:', __processing_tagname)
  console.log('------------------------------------------------')

  const inter = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  })
  inter.question('confirm? (y/n) ', function(ans) {
    if (ans == 'y' || ans == 'yes') {
      inter.close()
      startUpload({
        child_paths,
        gallery_list,
        total_picture_count,
      })
    } else {
      process.exit(0)
    }
    // pause the interface so the program can exit
    // inter.pause()
  })
}

async function startUpload({ total_picture_count, child_paths, gallery_list }: {
  total_picture_count: number
  child_paths: string[]
  gallery_list: Array<{
    gallery_name: string
    gallery_path: string
    picture_paths: string[]
  }>
}) {
  const start_date = new Date

  const __processing_tag = await requestAction('getTagIfNoexistsWillCreateIt', __processing_tagname)

  const upload_failures: Array<{
    error: any,
    picture_path: string
    gallery_name: string
    picture_filename: string
  }> = []

  let generate_count = 0

  const __uploaded_files: FileID[] = []

  await processingStatus(async ({ updateStatus, done }) => {
    let gallery_successes = 0
    const will_create_galleries = await concurrentMap(
      __GALLERY_CONCURRENT_LIMIT,
      gallery_list,
      async ({ gallery_name, gallery_path, picture_paths }) => {
        const release_date_P = getFileCreatedDate(gallery_path)

        let current_progress = 0
        const progress_prefix = () =>
          `(${(100 * (generate_count / total_picture_count)).toFixed(2)}%)`

        function CreateThumb() {
          const retry_limit = 5
          let retry_count = 0
          return (
            async function createThumb(picture_path: string) {
              const picture_filename = path.basename(picture_path)
              try {
                const picture_tags_P = readFileTags(picture_path)
                const picture_buf = await fs.promises.readFile(picture_path)
                const source_picture_sha256_P = bufferSha256(picture_buf)
                const file_id = await uploadFile(
                  picture_buf,
                  picture_filename,
                  'image'
                )
                __uploaded_files.push(file_id)

                const use_local = useLocal()

                const thumb = await (use_local ?
                  localGenerateThumbAndUploadBuffer(picture_buf) :
                  // localGenerateThumbAndUpload(file_id) :
                  requestAction('generateThumb', { file_id })
                )
                __uploaded_files.push(thumb.id)

                updateStatus(`${progress_prefix()}(${use_local ? 'use local' : 'use remote'}) processed: ${gallery_name}/${picture_filename}`)

                const source_picture_sha256 = await source_picture_sha256_P
                const picture_tags = await picture_tags_P

                current_progress += 1
                generate_count += 1

                return {
                  picture_filename,
                  file_id,
                  thumb,
                  source_picture_sha256: source_picture_sha256,
                  picture_tags: picture_tags,
                  picture_path,
                } as const
              } catch (error) {
                if (retry_count < retry_limit) {
                  retry_count += 1
                  return createThumb(picture_path)
                } else {
                  generate_count += 1
                  return {
                    is_error: true,
                    error,
                    gallery_name,
                    picture_filename,
                    picture_path,
                  } as const
                }
              }
            }
          )
        }

        const concurrent_uploaded = await concurrentMap(
          __PICTURE_CONCURRENT_LIMIT,
          picture_paths,
          CreateThumb()
        )

        const will_create_items: Array<{
          form(): Promise<ItemJSONForm>,
          file_id: FileID
          source_picture_sha256: string
          picture_filename: string
          picture_path: string
        }> = []
        for (const upload_result of concurrent_uploaded) {
          if (upload_result.is_error) {
            upload_failures.push(upload_result)
          } else {
            const { picture_filename, source_picture_sha256, picture_tags, file_id, thumb, picture_path } = upload_result
            will_create_items.push({
              file_id,
              source_picture_sha256,
              picture_filename,
              picture_path,
              form: async () => ({
                title: picture_filename,
                attributes: {},
                tags: [
                  ...(await tagnameListToTags([
                    __processing_tagname,
                    'media/picture',
                    'release_date/from/filedatetime',
                    ...picture_tags,
                    ...__picture_extra_tags,
                  ])).map(t => t.id),
                ],
                release_date: String(await release_date_P),
                parent: null,
                original: file_id,
                cover: thumb.id,
                cover_height: thumb.dimession.height || 0,
                cover_width: thumb.dimession.width || 0,
              })
            })
          }
        }

        if (will_create_items.length === 0) {
          throw new RangeError(`will_create_item_form.length === 0(gallery_name=${gallery_name})`)
        } else {
          gallery_successes += 1
          return {
            will_create_items,
            galleryForm: async () => ({
              title: gallery_name,
              attributes: {},
              tags: [
                ...(await tagnameListToTags([
                  __processing_tagname,
                  'media/gallery',
                  'release_date/from/filedatetime',
                  ...(await readFileTags(gallery_path)),
                  ...__gallery_extra_tags,
                ])).map(t => t.id),
              ],
              parent: null,
              release_date: String(await release_date_P),
            })
          }
        }
      },
    )

    done('')

    const filted_failures = upload_failures.filter(({ gallery_name, picture_filename }) => {
      picture_filename = picture_filename.trim()
      if (picture_filename === '.DS_Store') {
        console.log(`已过滤: ${picture_filename} <--> ${gallery_name}`)
        return false
      } else if (picture_filename === 'Icon') {
        console.log(`已过滤: ${picture_filename} <--> ${gallery_name}`)
        return false
      } else {
        return true
      }
    })
    if (filted_failures.length) {
      console.log('⚠️⚠️⚠️部分文件上传失败了，可能他们不是图片，请检查:')
      filted_failures.forEach(({ picture_path, error }) => {
        console.log('📄文件:', picture_path)
        console.log('❌error:', error)
        console.log('------------------------------------------------------------')
      })
    }

    const end_date = new Date
    const minutes = moment(end_date).diff(start_date, 'minutes')
    if (minutes === 0) {
      console.log('缩略图生成总用时：', moment(end_date).diff(start_date, 'seconds'), '秒')
    } else {
      console.log('缩略图生成总用时：', minutes, '分钟')
    }

    myConfirm('如果你确认无误，接下来将开始添加Item，你确定吗？', {
      async no() {
        await rollback(__processing_tag, __uploaded_files)
      },
      async yes() {
        console.log('current date', (new Date).toLocaleString())

        try {
          await concurrentMap(1, will_create_galleries, async ({ galleryForm, will_create_items }) => {
            await concurrentMap(5, will_create_items, async (will_create) => {
              const remote_picture_sha256 = await bufferSha256(await downloadFile(will_create.file_id))
              updateStatus(`validating sha256: ${will_create.picture_filename}(remote=${remote_picture_sha256})(source=${will_create.source_picture_sha256})`)
              if (remote_picture_sha256 !== will_create.source_picture_sha256) {
                throw (
                  new ProcessPictureError('SHA256_FAILURE', `sha256 valid fail(remote=${remote_picture_sha256})(source=${will_create.source_picture_sha256})`)
                )
              }
            })
          })

          await concurrentMap(1, will_create_galleries, async ({ galleryForm, will_create_items }) => {
            const gallery_form = await galleryForm()
            const created_picture_items = await concurrentMap(__PICTURE_CONCURRENT_LIMIT, will_create_items, async will_create => {
              const new_item = await requestAction('addItem', await will_create.form())
              updateStatus(`picture item created.(${gallery_form.title}/${new_item.title})`)
              return new_item
            })

            const gallery_item = await requestAction('addItem', {
              ...gallery_form,
              original: created_picture_items.map(i => i.id),
              cover: created_picture_items[0].cover || null,
              cover_height: created_picture_items[0].cover_height || 0,
              cover_width: created_picture_items[0].cover_width || 0,
            })
            updateStatus(`gallery item created.(${gallery_item.title})`)
          })
        } catch (err) {
          console.log('\n')
          done('')

          if (err instanceof ProcessPictureError) {
            if (err.type === 'SHA256_FAILURE') {
              console.error('🔍 文件 SHA256 校验失败！')
            }
          } else {
            console.error('❌ 发生了错误', err)
          }

          return await rollback(__processing_tag, __uploaded_files)
        }

        myConfirm('✅ 所有Item都添加完成，请确认', {
          async yes() {
            await requestAction('updateTag', {
              id: __processing_tag.id,
              data: { name: `${__processing_tag.name}/success` }
            })
            console.log('👌全部操作已完成')
          },
          async no() {
            await rollback(__processing_tag, __uploaded_files)
          }
        })
      },
    })
  })
}

async function rollback(processing_tag: Tag, files: FileID[]) {
  console.log('将回滚操作（移除已经创建的项目）')
  await timeout(1500)

  await processingStatus(async ({ updateStatus, done }) => {
    await concurrentMap(10, files, async (file_id) => {
      updateStatus(`删除文件：${file_id}`)
      await requestDeleteFile(file_id)
    })

    const processing_items = await requestAction('listing', {
      after_id: undefined,
      sort_by: 'id',
      desc: true,
      limit: 0,
      filter_rules: [{
        name: 'has_tag',
        input: processing_tag.id,
        invert: false,
        logic: 'and'
      }]
    })
    const multi_items = processing_items.filter(item => {
      return Array.isArray(item.original)
    })

    await concurrentMap(10, multi_items, async (gallery_item) => {
      await requestAction('updateItem', {
        id: gallery_item.id,
        data: { original: null }
      })
      updateStatus(`已解除相册[${gallery_item.title}]的父子关系`)
    })

    await concurrentMap(10, processing_items, async (item) => {
      await requestAction('deleteItem', item.id)
      updateStatus(`已移除项目: ${item.title}`)
    })

    await requestAction('deleteTag', { tag_id: processing_tag.id })

    done('')
  })

  console.log('所有操作已回滚')
}
