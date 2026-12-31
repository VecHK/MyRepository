import { sizeText } from '../Home/blob-gc'
import Copy from './Copy'
import {
  displayBlobId,
  formatTime,
  packCheckErrorText,
  packCheckKindLabel,
  shortId,
  type PackCheck,
} from './presentation'

export default function VerifyPanel({ check, inspect }: { check: PackCheck; inspect(id: string): void }) {
  const passed = check.checked_at !== null && !check.error && check.issues === 0 && check.report.length === 0
  return <section className="gc-verify">
    <p className="gc-verify-summary">
      上次校验：{check.checked_at === null ? '尚未校验' : formatTime(check.checked_at)}
      {' · '}Pack {check.packs.toLocaleString('zh-CN')} 个
      {' · '}已打开文件 {check.files.toLocaleString('zh-CN')} 个
      {' · '}读取字节 {sizeText(check.bytes)}
      {' · '}问题 {check.issues.toLocaleString('zh-CN')} 个
    </p>
    <p className="gc-note">深度校验会完整读取含存活记录的 Pack（整文件顺序读取，空 Pack 仅读文件头）与现有旧独立文件，并检查已登记旧文件是否缺失；只读校验，不修复也不删除。</p>
    {check.error && <p role="alert">{packCheckErrorText(check.error)}</p>}
    {passed && <p className="gc-pass">本次校验通过，未发现问题。</p>}
    {check.report.length > 0 && <>
      <div className="gc-table">
        <table><thead><tr>
          <th>类型</th><th>Blob ID</th><th>Pack / 路径</th><th>说明</th>
        </tr></thead><tbody>
          {check.report.map((issue, index) => {
            const id = issue.blob_id ? displayBlobId(issue.blob_id) : null
            return <tr key={`${issue.kind}:${issue.pack_id ?? ''}:${issue.blob_id ?? ''}:${issue.path ?? ''}:${index}`}>
              <td>{packCheckKindLabel(issue.kind)}</td>
              <td>{id
                ? <>
                  <button className="gc-id" title={id} onClick={() => inspect(id)}>{shortId(id)}</button>
                  <Copy id={id} />
                </>
                : '—'}</td>
              <td className="gc-issue-location">
                {issue.pack_id && <code title={issue.pack_id}>{issue.pack_id}</code>}
                {issue.path && <small>{issue.path}</small>}
                {!issue.pack_id && !issue.path && '—'}
              </td>
              <td className="gc-issue-message">{issue.message}</td>
            </tr>
          })}
        </tbody></table>
      </div>
      {check.issues > check.report.length
        && <p className="gc-note">共 {check.issues} 个问题，仅展示前 {check.report.length} 条。</p>}
    </>}
  </section>
}
