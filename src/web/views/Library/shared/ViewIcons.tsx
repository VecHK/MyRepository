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
