import { useContext } from 'react'
import type { ItemID, ItemRole } from '../../shared/item'
import { buildBasePath, buildDocumentPath, buildGalleryItemsPath, buildRelatedItemsPath } from '../app-routes'
import { MenuAction, MenuPopup, type MenuAnchor } from '../components/Menu'
import { PaneContext } from './useWorkspace'

function SplitAction({ path, back, afterId, label = '在右侧分栏打开' }: {
  path: string; back?: string; afterId?: string; label?: string
}) {
  const owner = useContext(PaneContext)
  if (!owner) return null
  const enabled = owner.canSplit(path)
  return (
    <MenuAction disabled={!enabled} title={enabled ? label : '最多支持 4 个分栏'}
      onSelect={() => owner.split(path, back, afterId)}>{label}</MenuAction>
  )
}

export function ItemSplits({ id, role, gallery, related }: {
  id: ItemID; role?: ItemRole; gallery?: boolean; related?: boolean
}) {
  const owner = useContext(PaneContext)
  if (!owner) return null
  const { pane } = owner
  const base = buildBasePath(pane.route.base)
  const search = pane.path.match(/\?.*$/)?.[0]
  return <>
    {role === 'doc' && <SplitAction path={buildDocumentPath(id)} />}
    {gallery && <SplitAction path={buildGalleryItemsPath(base, id, search)} back={pane.path} />}
    {related && <SplitAction path={buildRelatedItemsPath(base, id, search)} back={pane.path}
      afterId={pane.id} label="在右侧分栏查看关联项" />}
  </>
}

export function SidebarMenu({ path, anchor, close, open }: {
  path: string; anchor: MenuAnchor; close(): void; open(): void
}) {
  return (
    <MenuPopup anchor={anchor} onClose={close} label="页面操作">
      <MenuAction onSelect={open}>打开</MenuAction>
      <SplitAction path={path} />
    </MenuPopup>
  )
}
