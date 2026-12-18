type ViewIconProps = {
  className?: string
}

function icon_class(className: string | undefined): string {
  return `library-view-icon ${className ?? ''}`.trim()
}

export function GridViewIcon({ className }: ViewIconProps) {
  const cells = [3, 9.5, 16]
  return (
    <svg
      className={icon_class(className)}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      {cells.map(y => cells.map(x => (
        <rect
          key={`${x}-${y}`}
          x={x}
          y={y}
          width="5"
          height="5"
          rx="1"
        />
      )))}
    </svg>
  )
}

export function ListViewIcon({ className }: ViewIconProps) {
  return (
    <svg
      className={icon_class(className)}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="3" y="5" width="4" height="3" rx="1" />
      <rect x="9" y="5" width="12" height="3" rx="1.5" />
      <rect x="3" y="10.5" width="4" height="3" rx="1" />
      <rect x="9" y="10.5" width="12" height="3" rx="1.5" />
      <rect x="3" y="16" width="4" height="3" rx="1" />
      <rect x="9" y="16" width="12" height="3" rx="1.5" />
    </svg>
  )
}

export function RefreshIcon({ className }: ViewIconProps) {
  return (
    <svg
      className={icon_class(className)}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35Z" />
    </svg>
  )
}

export function CoverFlowIcon({ className }: ViewIconProps) {
  return (
    <svg
      className={icon_class(className)}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="2.5" y="5" width="7" height="14" rx="1.5" opacity="0.45" />
      <rect x="8" y="3" width="11" height="18" rx="2" />
      <rect x="17" y="5" width="4.5" height="14" rx="1.25" opacity="0.45" />
    </svg>
  )
}
