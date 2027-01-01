import { useState } from 'react'
import type { ActionRouteTable } from 'server/api'
import { requestAction } from 'web/api/action'
import Button from '../../components/Button'
import '../Preferences/index.scss'
import './index.scss'

type Report = ReturnType<ActionRouteTable['checkRepositoryIntegrity']>

export function IntegrityReport({ report }: { report: Report }) {
  return (
    <section className="preferences-section integrity-report">
      <h2 role="status">
        已检查 {report.checked_items} 个项目，{report.issue_count ? `发现 ${report.issue_count} 个问题` : '未发现问题'}
      </h2>
      {report.sections.map(section => (
        <div className="preferences-card" key={section.title}>
          <div className="preferences-field-header">
            <strong>{section.title}</strong>
            {section.count === 0
              ? <span className="preferences-saved">通过</span>
              : <span className="preferences-error">{section.count} 个问题</span>}
          </div>
          {section.issues.length > 0 && (
            <ul>
              {section.issues.map(({ item_id, message }, index) => (
                <li key={index}>
                  {item_id !== null && <code>Item #{item_id}</code>}
                  <span>{message}</span>
                </li>
              ))}
            </ul>
          )}
          {section.count > section.issues.length &&
            <p className="preferences-field-hint">仅列出前 {section.issues.length} 个问题。</p>}
        </div>
      ))}
    </section>
  )
}

export default function RepositoryIntegrityView({ onBack }: { onBack: () => void }) {
  const [report, setReport] = useState<Report | null>(null)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function check() {
    setChecking(true)
    setError(null)
    setReport(null)
    try {
      setReport(await requestAction('checkRepositoryIntegrity'))
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      setChecking(false)
    }
  }

  return (
    <main className="preferences-view">
      <div className="preferences-shell">
        <header className="preferences-header">
          <h1>仓库完整性检查</h1>
          <Button showShadow={false} onClick={onBack}>返回偏好设置</Button>
        </header>
        <p>检查 SQLite、项目树、标签计数、系统别名、文档、全文索引和 Blob 引用索引。只读数据库，不扫描物理文件，也不会修改或修复数据。</p>
        <div className="preferences-threshold-row">
          <Button showShadow={false} color-theme="primary" disabled={checking} onClick={check}>
            {checking ? '检查中…' : report ? '重新检查' : '开始检查'}
          </Button>
          {checking && <span role="status">大型仓库可能需要较长时间。</span>}
        </div>
        {error && <p role="alert" className="preferences-error">检查失败：{error}</p>}
        {report && <IntegrityReport report={report} />}
      </div>
    </main>
  )
}
