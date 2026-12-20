import ItemChildrenWindow from './ItemChildrenWindow'
import { useItemChildrenWindowStore } from './item-children-window-store'

export default function ItemChildrenWindowLayer() {
  const windows = useItemChildrenWindowStore(state => state.windows)
  const close_window = useItemChildrenWindowStore(state => state.close_window)

  return (
    <>
      {windows.map(window_record => (
        <ItemChildrenWindow
          key={window_record.id}
          window_record={window_record}
          on_close={() => close_window(window_record.id)}
        />
      ))}
    </>
  )
}
