import {
  forwardRef,
  type CSSProperties,
  type HTMLAttributes,
} from 'react'

import './LayoutDialog.scss'

export type LayoutDialogMode = 'absolute' | 'fixed'

export type LayoutDialogProps = HTMLAttributes<HTMLDivElement> & {
  /**
   * Positioning mode. `absolute` is relative to the nearest positioned
   * ancestor; `fixed` is relative to the viewport. Defaults to `fixed`.
   */
  mode?: LayoutDialogMode
}

export const LayoutDialog = forwardRef<HTMLDivElement, LayoutDialogProps>(
  function LayoutDialog({
    mode = 'fixed',
    className,
    style,
    children,
    ...props
  }, ref) {
    if (mode !== 'absolute' && mode !== 'fixed') {
      throw new TypeError('LayoutDialog mode 必须是 absolute 或 fixed')
    }

    const className_list = [
      'layout-dialog',
      `layout-dialog--${mode}`,
      className,
    ].filter(Boolean).join(' ')
    const merged_style: CSSProperties = {
      ...style,
      // mode 是定位的唯一来源，避免 style.position 让 absolute/fixed 失效。
      position: mode,
    }

    return (
      <div
        {...props}
        ref={ref}
        className={className_list}
        data-mode={mode}
        style={merged_style}
      >
        {children}
      </div>
    )
  },
)

LayoutDialog.displayName = 'LayoutDialog'

export default LayoutDialog
