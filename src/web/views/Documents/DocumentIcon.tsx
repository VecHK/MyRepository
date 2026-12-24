import type { DocumentRole } from '../../../shared/item'

export default function DocumentIcon({ role, open = false }: { role: DocumentRole; open?: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
      {role === 'dir' ? <>
        <path d="M2 19V5a1 1 0 0 1 1-1h6l2.5 3H20a1 1 0 0 1 1 1v2" />
        <path d={open ? 'M2 19l3-9h18l-3 9a1 1 0 0 1-1 1H3Z' : 'M21 10v9a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-9Z'} />
      </> : <>
        <path d="M5 3a1 1 0 0 1 1-1h8l5 5v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1Z" />
        <path d="M14 2v6h5M9 12h6M9 16h5" />
      </>}
    </svg>
  )
}
