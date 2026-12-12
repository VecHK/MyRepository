import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const script_dir = path.dirname(fileURLToPath(import.meta.url))
const root_dir = path.resolve(script_dir, '..')
const samples_dir = path.join(root_dir, 'samples')
const api_base = (process.env.REPOSITORY_API_URL || 'http://127.0.0.1:44998').replace(/\/$/, '')

async function action(name, payload) {
  const response = await fetch(`${api_base}/action`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: name, payload }),
  })
  if (!response.ok) {
    throw new Error(`${name} failed: ${response.status} ${await response.text()}`)
  }
  return response.json()
}

async function upload(file_path) {
  const bytes = await fs.readFile(file_path)
  const form = new FormData()
  form.append(
    'file',
    new Blob([bytes], { type: 'image/jpeg' }),
    path.basename(file_path),
  )
  const response = await fetch(`${api_base}/file`, {
    method: 'POST',
    body: form,
  })
  if (!response.ok) {
    throw new Error(`upload failed: ${response.status} ${await response.text()}`)
  }
  return response.json()
}

async function create_case({
  title,
  file_name,
  mode,
  direction,
  center_x,
  spine_width,
  face_width,
  manga_tag_id,
  readed_tag_id,
}) {
  const file_path = path.join(samples_dir, file_name)
  const image = await sharp(file_path).metadata()
  if (image.width === undefined || image.height === undefined) {
    throw new Error(`cannot read dimensions: ${file_name}`)
  }

  const file_id = await upload(file_path)
  const thumb = await action('generateThumb', {
    file_id,
    thumb_size: 300,
  })
  const thumb_width = thumb.dimession.width || 0
  const thumb_height = thumb.dimession.height || 0

  const child = await action('addItem', {
    title: `${title} source`,
    tags: [manga_tag_id],
    attributes: {},
    cover: thumb.id,
    original: file_id,
    cover_width: thumb_width,
    cover_height: thumb_height,
    parent: null,
    release_date: null,
  })

  let book_texture
  if (mode === 'no-spine') {
    book_texture = {
      version: 1,
      mode,
      direction,
      front_file_id: file_id,
      back_file_id: null,
      image_width: image.width,
      image_height: image.height,
    }
  } else {
    book_texture = {
      version: 1,
      mode,
      direction,
      composite_file_id: file_id,
      source_file_ids: [file_id],
      center_x,
      spine_width,
      face_width,
      image_width: image.width,
      image_height: image.height,
      ...(mode === 'spine-no-back' ? { back_missing: true } : {}),
    }
  }

  const parent = await action('addItem', {
    title,
    tags: [manga_tag_id, readed_tag_id],
    attributes: {
      book_texture: JSON.stringify(book_texture),
    },
    cover: thumb.id,
    original: [child.id],
    cover_width: thumb_width,
    cover_height: thumb_height,
    parent: null,
    release_date: null,
  })

  return {
    title,
    item_id: parent.id,
    child_id: child.id,
    file_id,
    mode,
    book_texture,
  }
}

async function main() {
  const manga_tag = await action('getTagIfNoexistsWillCreateIt', 'type/manga')
  const readed_tag = await action('getTagIfNoexistsWillCreateIt', 'status/Viewed')

  const cases = []
  cases.push(await create_case({
    title: '案例1 完整封面',
    file_name: 'cover_sample_1.jpg',
    mode: 'complete',
    direction: 'rtl',
    center_x: 0.51,
    spine_width: 0.065,
    face_width: 0.46,
    manga_tag_id: manga_tag.id,
    readed_tag_id: readed_tag.id,
  }))
  cases.push(await create_case({
    title: '案例2 完整封面带勒口',
    file_name: 'cover_sample_2.jpg',
    mode: 'complete',
    direction: 'rtl',
    center_x: 0.51,
    spine_width: 0.025,
    face_width: 0.35,
    manga_tag_id: manga_tag.id,
    readed_tag_id: readed_tag.id,
  }))
  cases.push(await create_case({
    title: '案例3 有书脊缺背面',
    file_name: 'cover_sample_3.jpg',
    mode: 'spine-no-back',
    direction: 'rtl',
    center_x: 0.915,
    spine_width: 0.08,
    face_width: 0.87,
    manga_tag_id: manga_tag.id,
    readed_tag_id: readed_tag.id,
  }))
  cases.push(await create_case({
    title: '案例4 无书脊无背面',
    file_name: 'cover_sample_4.jpg',
    mode: 'no-spine',
    direction: 'rtl',
    manga_tag_id: manga_tag.id,
    readed_tag_id: readed_tag.id,
  }))

  console.log(JSON.stringify({ api_base, cases }, null, 2))
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
