import MenuSelect from '../../components/Menu/MenuSelect'
import type { LibraryViewId } from './display'
import type { LibraryViewDefinition } from './view-registry'

export default function ViewModeMenu({
  views, active_id, on_change, menu_align = 'end',
}: {
  views: ReadonlyArray<LibraryViewDefinition>
  active_id: LibraryViewId
  on_change(view_id: LibraryViewId): void
  menu_align?: 'start' | 'end'
}) {
  const active = views.find(view => view.id === active_id) ?? views[0]
  const ActiveIcon = active.Icon
  return (
    <div className="library-view-mode">
      <MenuSelect
        radio
        label={`当前视图：${active.label}，切换视图`}
        triggerClass="library-view-mode-button"
        menuClass="library-view-menu"
        align={menu_align}
        value={active.id}
        options={views.map(({ id, label, Icon }) => ({
          value: id, label, icon: <Icon className="library-view-menu-icon" />,
        }))}
        onChange={on_change}
      >
        <ActiveIcon className="library-view-mode-icon" />
      </MenuSelect>
    </div>
  )
}
