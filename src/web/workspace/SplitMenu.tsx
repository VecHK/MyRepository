import { useContext, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { ItemID, ItemRole } from '../../shared/item'
import { buildBasePath, buildDocumentPath, buildGalleryItemsPath, buildRelatedItemsPath } from '../app-routes'
import type { MenuPoint } from '../views/Library/types'
import { PaneContext } from './useWorkspace'

function SplitAction({ path, close, back, afterId, label = '在右侧分栏打开' }: {
  path: string; close?(): void; back?: string; afterId?: string; label?: string
}) {
  const owner = useContext(PaneContext)
  if (!owner) return null
  const enabled = owner.canSplit(path)
  return <button type="button" role="menuitem" disabled={!enabled}
    title={enabled ? label : '最多支持 4 个分栏'} onClick={() => {
      close?.()
      owner.split(path, back, afterId)
    }}>{label}</button>
}

export function ItemSplits({ id, role, gallery, related, close }: {
  id: ItemID; role?: ItemRole; gallery?: boolean; related?: boolean; close?(): void
}) {
  const owner = useContext(PaneContext)
  if (!owner) return null
  const { pane } = owner
  const base = buildBasePath(pane.route.base)
  const search = pane.path.match(/\?.*$/)?.[0]
  return <>
    {role === 'doc' && <SplitAction path={buildDocumentPath(id)} close={close} />}
    {gallery && <SplitAction path={buildGalleryItemsPath(base, id, search)} back={pane.path} close={close} />}
    {related && <SplitAction path={buildRelatedItemsPath(base, id, search)} back={pane.path} close={close}
      afterId={pane.id} label="在右侧分栏查看关联项" />}
  </>
}

export function SidebarMenu({ path, point, close, open }: {
  path: string; point: MenuPoint; close(): void; open(): void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    function outside(event: PointerEvent) {
      if (!ref.current?.contains(event.target as Node)) close()
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') close()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escape)
    }
  }, [close])
  return createPortal(
    <div className="library-item-menu library-item-menu--popup" role="menu" ref={ref}
      onContextMenu={event => event.preventDefault()} onClick={event => event.stopPropagation()}
      onKeyDown={event => event.stopPropagation()}
      style={{ position: 'fixed', zIndex: 1000, left: Math.max(4, Math.min(point.x, innerWidth - 190)),
        top: Math.max(4, Math.min(point.y, innerHeight - 100)) }}>
      <button role="menuitem" type="button" onClick={() => { close(); open() }}>打开</button>
      <SplitAction path={path} close={close} />
    </div>, document.body)
}
