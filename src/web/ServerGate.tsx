import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'

import { requestAction } from 'web/api/action'
import type { BlobStorageStatus } from '../shared/blob-health'
import BlobStorageBlockedView from './BlobStorageBlockedView'

const STATUS_POLL_MS = 5000

type GateState =
  | { kind: 'checking' }
  | { kind: 'running' }
  | { kind: 'blocked'; status: BlobStorageStatus }
  | { kind: 'unreachable'; message: string }

function error_text(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export default function ServerGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<GateState>({ kind: 'checking' })
  const [skipping, setSkipping] = useState(false)
  const [error, setError] = useState('')
  const mounted = useRef(true)
  const sequence = useRef(0)

  const apply_status = useCallback((status: BlobStorageStatus) => {
    if (!mounted.current) return
    setError('')
    setState(status.blocked ? { kind: 'blocked', status } : { kind: 'running' })
  }, [])

  const check_status = useCallback(async (initial: boolean): Promise<void> => {
    const request = ++sequence.current
    try {
      const status = await requestAction('getStatus')
      if (request !== sequence.current) return
      apply_status(status)
    } catch (request_error) {
      if (initial && request === sequence.current && mounted.current) {
        setState({ kind: 'unreachable', message: error_text(request_error) })
      }
    }
  }, [apply_status])

  useEffect(() => {
    mounted.current = true
    void check_status(true)
    const timer = setInterval(() => { void check_status(false) }, STATUS_POLL_MS)
    return () => {
      mounted.current = false
      clearInterval(timer)
    }
  }, [check_status])

  async function skip() {
    const request = ++sequence.current
    setSkipping(true)
    setError('')
    try {
      const status = await requestAction('getStatus', { skip_blocked: true })
      if (request === sequence.current) apply_status(status)
    } catch (skip_error) {
      if (request === sequence.current && mounted.current) {
        setError(`跳过封锁失败：${error_text(skip_error)}`)
      }
    } finally {
      if (request === sequence.current && mounted.current) setSkipping(false)
    }
  }

  if (state.kind === 'checking') {
    return <main className="blob-blocked blob-blocked--loading"><p>正在检查服务状态…</p></main>
  }
  if (state.kind === 'unreachable') {
    return (
      <main className="blob-blocked">
        <article className="blob-blocked-card">
          <p className="blob-blocked-eyebrow">MYREPOSITORY · STATUS</p>
          <h1>无法连接服务</h1>
          <p className="blob-blocked-lead">启动前无法读取 getStatus，因此没有加载仓库内容。</p>
          <p className="blob-blocked-warning" role="alert">{state.message}</p>
          <div className="blob-blocked-actions">
            <button type="button" onClick={() => void check_status(true)}>重试</button>
          </div>
        </article>
      </main>
    )
  }
  if (state.kind === 'blocked') {
    return (
      <BlobStorageBlockedView
        status={state.status}
        skipping={skipping}
        error={error}
        on_skip={() => { void skip() }}
        on_recheck={() => { void check_status(true) }}
      />
    )
  }
  return <>{children}</>
}
