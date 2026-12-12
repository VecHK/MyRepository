export default function LibraryDotsIcon({ className }: { className: string }) {
  return (
    <svg
      className={`library-dots-icon ${className}`}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="3.4" y="10.4" width="3.2" height="3.2" />
      <rect x="10.4" y="10.4" width="3.2" height="3.2" />
      <rect x="17.4" y="10.4" width="3.2" height="3.2" />
    </svg>
  )
}
