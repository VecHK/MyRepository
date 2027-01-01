import { useCallback, useEffect, useRef, useState } from 'react'
import type { PackThresholdMiB } from '../../../shared/blob-pack'
import { appAlert } from '../../components/WindowDialog'
import Button from '../../components/Button'
import {
  formatPackFileSize,
  loadPreferences,
  purposeLabel,
  resolveThreshold,
  resolveThresholdOptions,
  savePackThresholdAndRefresh,
  type PreferencesData,
} from './preferences'
import './index.scss'

export type PreferencesPanelProps = {
  data: PreferencesData
  selected: PackThresholdMiB
  saving: boolean
  saved: boolean
  saved_threshold: PackThresholdMiB | null
  onSelect(value: PackThresholdMiB): void
  onSave(): void
}

export function PreferencesPanel({
  data,
  selected,
  saving,
  saved,
  saved_threshold,
  onSelect,
  onSave,
}: PreferencesPanelProps) {
  const options = resolveThresholdOptions(data.blob_pack_threshold_options_mib)
  const pack_file_size = formatPackFileSize(data.blob_pack_file_bytes)
  const purposes = data.blob_pack_purposes

  return (
    <div className="preferences-panel">
      <section className="preferences-section" aria-labelledby="preferences-pack-heading">
        <header className="preferences-section-header">
          <h2 id="preferences-pack-heading">Pack 存储</h2>
          <p>
            Blob 大小不超过上限时，新的、无已有副本的内容可写入 Pack 文件；超过上限的内容仍以独立文件存储。
          </p>
        </header>
        <div className="preferences-card">
          <div className="preferences-field">
            <div className="preferences-field-header">
              <label htmlFor="preferences-pack-file-size">Pack 文件大小</label>
              <span className="preferences-readonly-badge">只读</span>
            </div>
            <input
              id="preferences-pack-file-size"
              className="preferences-readonly-input"
              type="text"
              value={pack_file_size}
              readOnly
              aria-readonly="true"
              aria-describedby="preferences-pack-file-size-hint"
            />
            <p id="preferences-pack-file-size-hint" className="preferences-field-hint">
              固定为 {pack_file_size}，不可修改。
            </p>
          </div>

          <div className="preferences-field">
            <label htmlFor="preferences-blob-threshold">单个 Blob 大小上限</label>
            <div className="preferences-threshold-row">
              <select
                id="preferences-blob-threshold"
                className="preferences-threshold-select"
                value={selected}
                disabled={saving}
                aria-describedby="preferences-blob-threshold-hint"
                onChange={event => {
                  const next = options.find(option => String(option) === event.target.value)
                  if (next !== undefined) {
                    onSelect(next)
                  }
                }}
              >
                {options.map(option => (
                  <option key={option} value={option}>{option} MiB</option>
                ))}
              </select>
              <Button
                type="button"
                className="preferences-save-button"
                color-theme="primary"
                showShadow={false}
                disabled={saving}
                onClick={onSave}
              >
                {saving ? '保存中…' : '保存'}
              </Button>
            </div>
            <p id="preferences-blob-threshold-hint" className="preferences-field-hint">
              只影响之后新增的物理副本；已有副本直接复用，不迁移已有数据。
            </p>
            {saved && (
              <p className="preferences-saved" role="status">
                已保存：单个 Blob 大小上限为 {saved_threshold ?? selected} MiB
              </p>
            )}
          </div>

          <div className="preferences-field">
            <div className="preferences-field-header">
              <span className="preferences-field-label">启用 Pack 的用途</span>
              <span className="preferences-readonly-badge">只读</span>
            </div>
            {purposes.length > 0
              ? (
                <ul className="preferences-purpose-list" aria-label="启用 Pack 的用途（只读）">
                  {purposes.map(purpose => {
                    const label = purposeLabel(purpose)
                    return (
                      <li key={purpose} className="preferences-purpose" data-purpose={purpose}>
                        <code>{purpose}</code>
                        {label !== purpose && <span>{label}</span>}
                      </li>
                    )
                  })}
                </ul>
              )
              : <p className="preferences-purpose-empty">当前未启用任何用途</p>}
            <p className="preferences-field-hint">
              由 YAML 的 <code>blob_pack.purposes</code> 控制，本页只能查看、不能修改；修改 YAML 后重启服务生效。
            </p>
          </div>
        </div>
      </section>

      <section className="preferences-section" aria-labelledby="preferences-notes-heading">
        <h2 id="preferences-notes-heading">说明</h2>
        <div className="preferences-card preferences-notes">
          <ul>
            <li>阈值只影响之后新增的物理副本；已有副本会直接复用。</li>
            <li>修改阈值不迁移已有数据，也不会重写或删除现有文件。</li>
            <li>
              启用哪些用途由 YAML 的 <code>blob_pack.purposes</code> 决定，修改后需要重启服务生效。
            </li>
          </ul>
        </div>
      </section>
    </div>
  )
}

export default function PreferencesView({ onOpenIntegrity }: { onOpenIntegrity: () => void }) {
  const [data, setData] = useState<PreferencesData | null>(null)
  const [selected, setSelected] = useState<PackThresholdMiB | null>(null)
  const [loading, setLoading] = useState(true)
  const [load_error, setLoadError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [saved_threshold, setSavedThreshold] = useState<PackThresholdMiB | null>(null)
  const request_id_ref = useRef(0)

  const load = useCallback(async () => {
    const request_id = ++request_id_ref.current
    setLoading(true)
    setLoadError(null)
    try {
      const next = await loadPreferences()
      if (request_id !== request_id_ref.current) {
        return
      }
      setData(next)
      setSelected(
        resolveThreshold(
          next.blob_pack_threshold_mib,
          resolveThresholdOptions(next.blob_pack_threshold_options_mib),
        ),
      )
      setSaved(false)
      setSavedThreshold(null)
    } catch (error) {
      if (request_id !== request_id_ref.current) {
        return
      }
      console.error('读取偏好设置失败', error)
      setLoadError(error instanceof Error && error.message ? error.message : '读取偏好设置失败')
    } finally {
      if (request_id === request_id_ref.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    void load()
    return () => {
      request_id_ref.current += 1
    }
  }, [load])

  async function save() {
    if (selected === null || saving) {
      return
    }
    setSaving(true)
    setSaved(false)
    try {
      const outcome = await savePackThresholdAndRefresh(selected)
      setData(current => (
        outcome.preferences
        ?? (current === null ? current : { ...current, blob_pack_threshold_mib: outcome.threshold_mib })
      ))
      setSelected(outcome.threshold_mib)
      setSavedThreshold(outcome.threshold_mib)
      setSaved(true)
    } catch (error) {
      console.error('保存 Pack 阈值失败', error)
      const message = error instanceof Error && error.message ? error.message : '请稍后重试'
      await appAlert(`保存失败：${message}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <main className="preferences-view">
      <div className="preferences-shell">
        <header className="preferences-header">
          <h1>偏好设置</h1>
          <Button showShadow={false} onClick={onOpenIntegrity}>仓库完整性检查</Button>
        </header>
        {loading
          ? <p className="preferences-status" role="status">正在读取偏好设置…</p>
          : load_error !== null
            ? (
              <div className="preferences-error" role="alert">
                <p>读取偏好设置失败：{load_error}</p>
                <Button
                  type="button"
                  className="preferences-retry-button"
                  color-theme="normal"
                  showShadow={false}
                  onClick={() => { void load() }}
                >
                  重试
                </Button>
              </div>
            )
            : data !== null && selected !== null
              ? (
                <PreferencesPanel
                  data={data}
                  selected={selected}
                  saving={saving}
                  saved={saved}
                  saved_threshold={saved_threshold}
                  onSelect={next => {
                    setSelected(next)
                    setSaved(false)
                  }}
                  onSave={() => { void save() }}
                />
              )
              : null}
      </div>
    </main>
  )
}
