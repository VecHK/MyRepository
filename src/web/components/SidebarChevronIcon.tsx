export default function SidebarChevronIcon({
  expanded,
  className,
}: {
  expanded: boolean
  className?: string
}) {
  return (
    <svg
      className={className}
      width="10"
      height="10"
      viewBox="0 0 10 10"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={expanded ? 'M2 3.5L5 6.75L8 3.5' : 'M3.5 2L6.75 5L3.5 8'} />
    </svg>
  )
}
