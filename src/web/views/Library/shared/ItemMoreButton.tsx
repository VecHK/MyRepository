import { MenuButton, type MenuAnchor } from '../../../components/Menu'

import LibraryDotsIcon from './LibraryDotsIcon'

type Props = {
  open: boolean
  on_open: (anchor: MenuAnchor) => void
  on_close: () => void
}

export default function ItemMoreButton({ open, on_open, on_close }: Props) {
  return (
    <div className="library-more icon-wrapper">
      <LibraryDotsIcon className="library-more-icon icon" />
      <MenuButton className="click-area" aria-label="项目菜单" open={open} onOpen={on_open} onClose={on_close} />
    </div>
  )
}
