import { createWriteStream } from 'node:fs'
import { createReadStream } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { JsonStreamStringify } from 'json-stream-stringify'
import chain from 'stream-chain'
import { parser } from 'stream-json'
import { streamArray } from 'stream-json/streamers/stream-array.js'

export type JSONObject =
  null | number | string | boolean |
  Array<JSONObject> |
  { [k: string]: JSONObject }

export async function readJSON<D extends unknown>(json_path: string) {
  let json_string: string
  try {
    json_string = await readFile(json_path, { encoding: 'utf-8' })
  } catch (cause) {
    throw new Error(`${json_path}读取失败`, { cause })
  }

  try {
    const js_object = JSON.parse(json_string) as JSONObject
    return js_object as D
  } catch (cause) {
    throw new Error(`${json_path}解析失败`, { cause })
  }
}

export async function saveJSON<D extends any>(
  json_path: string,
  json_object: D
) {
  try {
    await writeFile(json_path, JSON.stringify(json_object))
  } catch (cause) {
    throw new Error(`${json_path}写入失败`, { cause })
  }
}

export async function saveJSONStream<D>(
  json_path: string,
  json_object: D
) {
  try {
    await pipeline(
      new JsonStreamStringify(json_object),
      createWriteStream(json_path, { encoding: 'utf8' }),
    )
  } catch (cause) {
    throw new Error(`${json_path}写入失败`, { cause })
  }
}

/**
 * 逐个读取顶层 JSON 数组中的元素，避免把整个文件读成单个 JS 字符串。
 * Node 的字符串长度上限会阻止用 readFile + JSON.parse 读取数百 MB 的 items.json。
 */
export async function forEachJSONArrayItem<D>(
  json_path: string,
  on_item: (item: D, index: number) => void | Promise<void>,
): Promise<number> {
  let item_error: unknown
  let has_item_error = false
  let item_count = 0

  try {
    const stream = chain([
      createReadStream(json_path, { encoding: 'utf8' }),
      parser(),
      streamArray(),
    ])

    for await (const entry of stream) {
      try {
        await on_item(entry.value as D, item_count)
      } catch (error) {
        item_error = error
        has_item_error = true
        break
      }
      item_count += 1
    }
  } catch (cause) {
    if (
      cause instanceof Error &&
      cause.message.includes('Top-level object should be an array')
    ) {
      throw new Error(`${json_path} 必须是数组`, { cause })
    }
    throw new Error(`${json_path}读取失败`, { cause })
  }

  if (has_item_error) {
    throw item_error
  }
  return item_count
}
