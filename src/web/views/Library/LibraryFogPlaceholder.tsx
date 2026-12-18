export default function LibraryFogPlaceholder({
  count,
  view_id,
}: {
  count: number
  view_id: string
}) {
  const is_list = view_id === 'list'
  const slots = Math.min(Math.max(count, 1), is_list ? 12 : 24)

  return (
    <div
      className={`library-fog library-fog--${is_list ? 'list' : 'grid'}`}
      role="status"
      aria-label="正在加载标签信息"
    >
      {Array.from({ length: slots }, (_, index) => (
        <div
          key={index}
          className="library-fog-item"
          aria-hidden="true"
        />
      ))}
    </div>
  )
}
