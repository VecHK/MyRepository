import { useEffect, useMemo, useState } from 'react'

import type { FileID } from 'server/core/File'
import type { Item } from 'server/core/Item'
import { fileId2Url, requestAction } from 'web/api/action'
import {
  PAGE_DIRECTION_ATTRIBUTE,
  getPageDirection,
} from 'web/utils/page-direction'
import { baseURL } from 'web/utils/request'
import {
  BOOK_TEXTURE_ATTRIBUTE,
  getMissingBackPlaceholderWidth,
  serializeBookTexture,
  type BookDirection,
  type BookTextureConfig,
} from './book-texture'
import './index.scss'

type DialogMode = 'complete' | 'no-spine' | 'spine-no-back'

type SourceOption = {
  item: Item
  file_id: FileID
  preview_url: string
}

type CompositePreview = {
  blob: Blob
  url: string
  width: number
  height: number
}

const MODE_LABELS: Record<DialogMode, string> = {
  complete: '完整封面',
  'no-spine': '这个漫画没有书脊',
  'spine-no-back': '这个漫画有书脊但缺失背面',
}

function load_image(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = reject
    image.src = url
  })
}

function canvas_to_blob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob === null) {
        reject(new Error('无法创建拼接图片'))
      } else {
        resolve(blob)
      }
    }, 'image/jpeg', 0.92)
  })
}

async function upload_blob(blob: Blob): Promise<FileID> {
  const form = new FormData()
  form.append('file', blob, 'book-texture.jpg')
  const response = await fetch(baseURL`file`, {
    method: 'POST',
    body: form,
  })
  if (!response.ok) {
    throw new Error(`上传完整贴图失败: ${response.status}`)
  }
  return response.json()
}

function get_source_options(item: Item, children: Item[]): SourceOption[] {
  const candidates = children.length > 0 ? children : [item]
  return candidates.flatMap(candidate => {
    const file_id = (
      !Array.isArray(candidate.original) && candidate.original !== null
    ) ? candidate.original : null
    if (file_id === null) {
      return []
    }
    return [{
      item: candidate,
      file_id,
      preview_url: candidate.cover === null
        ? fileId2Url(file_id)
        : fileId2Url(candidate.cover),
    }]
  })
}

export default function BookTextureDialog({
  item,
  onClose,
  onSaved,
}: {
  item: Item
  onClose: () => void
  onSaved: (item: Item) => void
}) {
  const [mode, setMode] = useState<DialogMode>('complete')
  const [direction, setDirection] = useState<BookDirection>(() => (
    getPageDirection(item) ?? 'rtl'
  ))
  const [step, setStep] = useState<'source' | 'crop'>('source')
  const [sources, setSources] = useState<SourceOption[]>([])
  const [selected, setSelected] = useState<SourceOption[]>([])
  const [front, setFront] = useState<SourceOption | null>(null)
  const [back, setBack] = useState<SourceOption | null>(null)
  const [composite, setComposite] = useState<CompositePreview | null>(null)
  const [front_size, setFrontSize] = useState<{ width: number, height: number } | null>(null)
  const [center_x, setCenterX] = useState(0.5)
  const [spine_width, setSpineWidth] = useState(0.08)
  const [face_width, setFaceWidth] = useState(0.42)
  const [loading_sources, setLoadingSources] = useState(true)
  const [processing, setProcessing] = useState(false)
  const [error, setError] = useState<unknown>(null)

  useEffect(() => {
    let active = true
    ;(async () => {
      if (!Array.isArray(item.original) || item.original.length === 0) {
        return []
      }
      return requestAction('getItems', item.original)
    })().then(children => {
      if (active) {
        setSources(get_source_options(item, children))
      }
    }).catch(setError).finally(() => {
      if (active) {
        setLoadingSources(false)
      }
    })
    return () => {
      active = false
    }
  }, [item])

  useEffect(() => {
    return () => {
      if (composite !== null) {
        URL.revokeObjectURL(composite.url)
      }
    }
  }, [composite])

  const selected_count = mode === 'no-spine'
    ? (front === null ? 0 : 1) + (back === null ? 0 : 1)
    : selected.length

  const can_next = mode === 'no-spine'
    ? front !== null
    : selected.length > 0

  const crop_preview = useMemo(() => {
    const image_width = composite?.width ?? 0
    const image_height = composite?.height ?? 0
    const spine_start = Math.max(0, Math.min(1, center_x - spine_width / 2))
    const spine_end = Math.max(spine_start, Math.min(1, center_x + spine_width / 2))
    const left_start = Math.max(0, spine_start - face_width)
    const right_end = Math.min(1, spine_end + face_width)
    return {
      image_width,
      image_height,
      spine: {
        left: spine_start * 100,
        width: Math.max(0, (spine_end - spine_start) * 100),
      },
      left: {
        left: left_start * 100,
        width: Math.max(0, (spine_start - left_start) * 100),
      },
      right: {
        left: spine_end * 100,
        width: Math.max(0, (right_end - spine_end) * 100),
      },
    }
  }, [center_x, composite, face_width, spine_width])

  function switch_mode(next: DialogMode) {
    setMode(next)
    setStep('source')
    setError(null)
  }

  function toggle_source(source: SourceOption) {
    setSelected(prev => (
      prev.some(item => item.file_id === source.file_id)
        ? prev.filter(item => item.file_id !== source.file_id)
        : [...prev, source]
    ))
  }

  async function prepare_next() {
    setError(null)
    setProcessing(true)
    try {
      if (mode === 'no-spine') {
        if (front === null) {
          return
        }
        const image = await load_image(fileId2Url(front.file_id))
        setFrontSize({
          width: image.naturalWidth,
          height: image.naturalHeight,
        })
        setStep('crop')
        return
      }

      const images = await Promise.all(
        selected.map(source => load_image(fileId2Url(source.file_id))),
      )
      const height = Math.max(...images.map(image => image.naturalHeight))
      const widths = images.map(image => (
        image.naturalWidth * (height / image.naturalHeight)
      ))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(widths.reduce((sum, width) => sum + width, 0)))
      canvas.height = height
      const context = canvas.getContext('2d')
      if (context === null) {
        throw new Error('无法创建拼接画布')
      }
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      let x = 0
      for (let index = 0; index < images.length; index += 1) {
        const image = images[index]
        const width = widths[index]
        context.drawImage(image, x, 0, width, height)
        x += width
      }

      let output_canvas = canvas
      if (mode === 'spine-no-back') {
        const back_width = getMissingBackPlaceholderWidth(
          canvas.width,
          face_width,
          spine_width,
        )
        const synthetic = document.createElement('canvas')
        synthetic.width = canvas.width + back_width
        synthetic.height = canvas.height
        const synthetic_context = synthetic.getContext('2d')
        if (synthetic_context === null) {
          throw new Error('无法创建缺失背面合成画布')
        }

        const source_x = direction === 'rtl' ? 0 : back_width
        const back_x = direction === 'rtl' ? canvas.width : 0
        synthetic_context.fillStyle = '#d6d6d6'
        synthetic_context.fillRect(back_x, 0, back_width, canvas.height)
        synthetic_context.strokeStyle = 'rgba(0, 0, 0, 0.07)'
        synthetic_context.lineWidth = 2
        for (let line_x = -canvas.height; line_x < back_width; line_x += 18) {
          synthetic_context.beginPath()
          synthetic_context.moveTo(back_x + line_x, 0)
          synthetic_context.lineTo(back_x + line_x + canvas.height, canvas.height)
          synthetic_context.stroke()
        }
        synthetic_context.strokeStyle = 'rgba(0, 0, 0, 0.18)'
        synthetic_context.lineWidth = 2
        synthetic_context.strokeRect(
          back_x + 1,
          1,
          Math.max(0, back_width - 2),
          Math.max(0, canvas.height - 2),
        )
        synthetic_context.drawImage(canvas, source_x, 0)
        output_canvas = synthetic
      }

      const blob = await canvas_to_blob(output_canvas)
      setComposite({
        blob,
        url: URL.createObjectURL(blob),
        width: output_canvas.width,
        height: output_canvas.height,
      })
      setStep('crop')
    } catch (reason) {
      setError(reason)
    } finally {
      setProcessing(false)
    }
  }

  async function save() {
    setError(null)
    setProcessing(true)
    try {
      let config: BookTextureConfig
      if (mode === 'no-spine') {
        if (front === null || front_size === null) {
          throw new Error('请选择正面图片')
        }
        config = {
          version: 1,
          mode: 'no-spine',
          front_file_id: front.file_id,
          back_file_id: back?.file_id ?? null,
          image_width: front_size.width,
          image_height: front_size.height,
        }
      } else {
        if (composite === null) {
          throw new Error('完整贴图尚未生成')
        }
        const composite_file_id = await upload_blob(composite.blob)
        const base = {
          version: 1 as const,
          composite_file_id,
          source_file_ids: selected.map(source => source.file_id),
          center_x,
          spine_width,
          face_width,
          image_width: composite.width,
          image_height: composite.height,
        }
        config = mode === 'spine-no-back'
          ? {
              ...base,
              mode: 'spine-no-back',
              back_missing: true,
            }
          : {
              ...base,
              mode: 'complete',
            }
      }

      const attributes = {
        ...item.attributes,
        [PAGE_DIRECTION_ATTRIBUTE]: direction,
        [BOOK_TEXTURE_ATTRIBUTE]: serializeBookTexture(config),
      }
      await requestAction('updateItem', {
        id: item.id,
        data: { attributes },
      })
      onSaved({ ...item, attributes })
    } catch (reason) {
      setError(reason)
    } finally {
      setProcessing(false)
    }
  }

  return (
    <div className="book-texture-backdrop" role="presentation">
      <div className="book-texture-dialog" role="dialog" aria-modal="true">
        <div className="book-texture-head">
          <h2>设定图书贴图</h2>
          <button type="button" onClick={onClose}>关闭</button>
        </div>

        <div className="book-texture-modes">
          {(Object.keys(MODE_LABELS) as DialogMode[]).map(value => (
            <button
              key={value}
              type="button"
              className={mode === value ? 'active' : ''}
              onClick={() => switch_mode(value)}
            >{MODE_LABELS[value]}</button>
          ))}
        </div>

        {
          step === 'source' && (
            <>
              <div className="book-texture-direction">
                <span>阅读方向</span>
                <select
                  value={direction}
                  onChange={event => setDirection(event.target.value as BookDirection)}
                >
                  <option value="rtl">RTL</option>
                  <option value="ltr">LTR</option>
                </select>
              </div>

              {
                loading_sources
                  ? <div className="book-texture-message">读取图片…</div>
                  : sources.length === 0
                    ? <div className="book-texture-message">没有可用的子项目图片</div>
                    : mode === 'no-spine'
                      ? (
                        <div className="book-texture-slots">
                          <div>
                            <strong>正面（必选）</strong>
                            <div className="book-texture-source-grid">
                              {sources.map(source => (
                                <button
                                  type="button"
                                  key={source.file_id}
                                  className={front?.file_id === source.file_id ? 'selected' : ''}
                                  onClick={() => setFront(source)}
                                >
                                  <img src={source.preview_url} alt="" />
                                  <span>{source.item.title}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                          <div>
                            <strong>背面（可选，缺省则 fallback）</strong>
                            <div className="book-texture-source-grid">
                              {sources.map(source => (
                                <button
                                  type="button"
                                  key={source.file_id}
                                  className={back?.file_id === source.file_id ? 'selected' : ''}
                                  onClick={() => setBack(
                                    back?.file_id === source.file_id ? null : source,
                                  )}
                                >
                                  <img src={source.preview_url} alt="" />
                                  <span>{source.item.title}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      )
                      : (
                        <div className="book-texture-source-grid">
                          {sources.map(source => {
                            const index = selected.findIndex(
                              item => item.file_id === source.file_id,
                            )
                            return (
                              <button
                                type="button"
                                key={source.file_id}
                                className={index === -1 ? '' : 'selected'}
                                onClick={() => toggle_source(source)}
                              >
                                <img src={source.preview_url} alt="" />
                                <span>{source.item.title}</span>
                                {index !== -1 && <b>{index + 1}</b>}
                              </button>
                            )
                          })}
                        </div>
                      )
              }

              <div className="book-texture-footer">
                <span>已选择 {selected_count} 张</span>
                <button
                  type="button"
                  disabled={!can_next || processing}
                  onClick={() => void prepare_next()}
                >下一步</button>
              </div>
            </>
          )
        }

        {
          step === 'crop' && (
            <>
              {
                mode === 'no-spine'
                  ? (
                    <div className="book-texture-no-spine-preview">
                      <div>
                        <p>正面</p>
                        {front !== null && <img src={front.preview_url} alt="" />}
                      </div>
                      <div>
                        <p>背面</p>
                        {
                          back === null
                            ? <div className="book-texture-missing-face">缺少背面，使用 fallback</div>
                            : <img src={back.preview_url} alt="" />
                        }
                      </div>
                    </div>
                  )
                  : (
                    <>
                      <div className="book-texture-crop-preview">
                        {composite !== null && <img src={composite.url} alt="" />}
                        <div
                          className={`book-texture-crop-box is-frame ${
                            mode === 'spine-no-back' && direction === 'ltr'
                              ? 'is-missing'
                              : ''
                          }`}
                          style={{
                            left: `${crop_preview.left.left}%`,
                            width: `${crop_preview.left.width}%`,
                          }}
                        >{
                          direction === 'rtl'
                            ? '正面'
                            : mode === 'spine-no-back' ? '背面（缺失）' : '背面'
                        }</div>
                        <div
                          className="book-texture-crop-box is-spine"
                          style={{
                            left: `${crop_preview.spine.left}%`,
                            width: `${crop_preview.spine.width}%`,
                          }}
                        >书脊</div>
                        <div
                          className={`book-texture-crop-box is-frame ${
                            mode === 'spine-no-back' && direction === 'rtl'
                              ? 'is-missing'
                              : ''
                          }`}
                          style={{
                            left: `${crop_preview.right.left}%`,
                            width: `${crop_preview.right.width}%`,
                          }}
                        >{
                          direction === 'ltr'
                            ? '正面'
                            : mode === 'spine-no-back' ? '背面（缺失）' : '背面'
                        }</div>
                      </div>
                      {
                        mode === 'spine-no-back' && (
                          <div className="book-texture-missing-back-note">
                            背面缺失，将使用灰色 fallback
                          </div>
                        )
                      }

                      <label>
                        中线位置 {Math.round(center_x * 100)}%
                        <input
                          type="range"
                          min="0"
                          max="1"
                          step="0.001"
                          value={center_x}
                          onChange={event => setCenterX(Number(event.target.value))}
                        />
                      </label>
                      <label>
                        书脊宽度 {Math.round(spine_width * 100)}%
                        <input
                          type="range"
                          min="0.01"
                          max="0.3"
                          step="0.001"
                          value={spine_width}
                          onChange={event => setSpineWidth(Number(event.target.value))}
                        />
                      </label>
                      <label>
                        书面宽度 {Math.round(face_width * 100)}%
                        <input
                          type="range"
                          min="0.1"
                          max="0.6"
                          step="0.001"
                          value={face_width}
                          onChange={event => setFaceWidth(Number(event.target.value))}
                        />
                      </label>
                    </>
                  )
              }

              <div className="book-texture-footer">
                <button type="button" onClick={() => setStep('source')}>上一步</button>
                <button
                  type="button"
                  disabled={processing}
                  onClick={() => void save()}
                >{processing ? '保存中…' : '保存'}</button>
              </div>
            </>
          )
        }

        {error !== null && (
          <div className="book-texture-error">操作失败，请重试</div>
        )}
      </div>
    </div>
  )
}
