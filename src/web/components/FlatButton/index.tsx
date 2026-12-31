import {
  forwardRef,
  type CSSProperties,
} from 'react'

import type { ButtonProps } from '../Button'
import {
  parseHslColor,
  resolveButtonTheme,
  type HslColor,
} from '../Button/theme'
import './FlatButton.scss'

export type FlatButtonProps = Omit<ButtonProps, 'showShadow'> & {
  /** Overrides the border color derived from color-theme. */
  borderColor?: HslColor
}

type FlatButtonStyleWithVariables = CSSProperties & Record<`--flat-button-${string}`, string>

export const FlatButton = forwardRef<HTMLButtonElement, FlatButtonProps>(function FlatButton({
  'color-theme': color_theme = 'normal',
  borderColor,
  active = false,
  hoverCursor = 'pointer',
  disabled = false,
  className,
  style,
  type = 'button',
  ...rest
}, ref) {
  const tokens = resolveButtonTheme(color_theme, false)
  if (borderColor !== undefined) parseHslColor(borderColor, 'borderColor')
  const border_color = borderColor ?? tokens.borderColor
  const variables: FlatButtonStyleWithVariables = {
    '--flat-button-background': tokens.gradientBottom,
    '--flat-button-border-color': border_color,
    '--flat-button-font-color': tokens.fontColor,
    '--flat-button-pressed-background': border_color,
  }
  return (
    <button
      ref={ref}
      {...rest}
      type={type}
      disabled={disabled}
      data-active={active ? 'true' : undefined}
      className={className === undefined ? 'app-flat-button' : `app-flat-button ${className}`}
      style={{
        ...style,
        ...variables,
        cursor: disabled ? 'not-allowed' : hoverCursor,
      }}
    />
  )
})

export type { ButtonColorTheme, HslColor } from '../Button/theme'
export default FlatButton
