import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const script_dir = path.dirname(fileURLToPath(import.meta.url))
const root_dir = path.resolve(script_dir, '..')
const samples_dir = path.join(root_dir, 'new_samples')
const api_base = (process.env.REPOSITORY_API_URL || 'http://127.0.0.1:44998').replace(/\/$/, '')
const image_ext = /\.(jpe?g|png|webp|gif|avif)$/i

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

async function create_case(file_name, manga_tag_id, readed_tag_id) {
  const file_path = path.join(samples_dir, file_name)
  const title = `新样本 ${path.basename(file_name, path.extname(file_name))}`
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

  const parent = await action('addItem', {
    title,
    // 贴图由用户在「设定图书贴图」中手动设置，不写入 book_texture
    attributes: {},
    tags: [manga_tag_id, readed_tag_id],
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
  }
}

async function main() {
  const entries = await fs.readdir(samples_dir)
  const files = entries
    .filter(name => image_ext.test(name))
    .sort()
  const manga_tag = await action('getTagIfNoexistsWillCreateIt', 'type/manga')
  const readed_tag = await action('getTagIfNoexistsWillCreateIt', 'status/Viewed')
  const created = []
  for (const file of files) {
    created.push(await create_case(file, manga_tag.id, readed_tag.id))
  }
  console.log(JSON.stringify({ api_base, created }, null, 2))
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
