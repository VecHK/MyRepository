import { useState } from 'react'
import { appAlert } from '../../components/WindowDialog'

export default function Copy({ id }: { id: string }) {
  const [copied, setCopied] = useState(false)
  return <button className="gc-copy" title={id} onClick={async () => {
    try { await navigator.clipboard.writeText(id); setCopied(true) }
    catch { await appAlert(id) }
  }}>{copied ? '已复制' : '复制'}</button>
}
