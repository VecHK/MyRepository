import { createWriteStream } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { JsonStreamStringify } from 'json-stream-stringify'

export type JSONObject =
  null | number | string | boolean |
  Array<JSONObject> |
  { [k: string]: JSONObject }

export async function readJSON<D extends unknown>(json_path: string) {
  try {
    const json_string = await readFile(json_path, { encoding: 'utf-8' })

    try {
      const js_object = JSON.parse(json_string) as JSONObject
      return js_object as D
    } catch (cause) {
      throw new Error(`${json_path}解析失败`, { cause })
    }
  } catch (cause) {
    throw new Error(`${json_path}读取失败`, { cause })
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
