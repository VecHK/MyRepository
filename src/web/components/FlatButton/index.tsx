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

export type FlatButtonVariant = 'solid' | 'outline'

export type FlatButtonProps = Omit<ButtonProps, 'showShadow'> & {
  /** `solid` uses the theme color as background; `outline` is transparent with a border. */
  variant?: FlatButtonVariant
  /** Overrides the border color derived from color-theme. */
  borderColor?: HslColor
}

type FlatButtonStyleWithVariables = CSSProperties & Record<`--flat-button-${string}`, string>

export const FlatButton = forwardRef<HTMLButtonElement, FlatButtonProps>(function FlatButton({
  'color-theme': color_theme = 'normal',
  variant = 'solid',
  borderColor,
  active = false,
  hoverCursor = 'pointer',
  disabled = false,
  className,
  style,
  type = 'button',
  ...rest
}, ref) {
  if (variant !== 'solid' && variant !== 'outline') {
    throw new TypeError('FlatButton variant 必须是 solid 或 outline')
  }
  const tokens = resolveButtonTheme(color_theme, false)
  const border_color = borderColor ?? tokens.borderColor
  const font = parseHslColor(tokens.fontColor, 'color-theme.fontColor')
  const border = parseHslColor(border_color, 'borderColor')
  const outline = variant === 'outline'
  const resting_font_color = outline && border.l < font.l
    ? border_color
    : tokens.fontColor
  const variables: FlatButtonStyleWithVariables = {
    '--flat-button-background': outline ? 'transparent' : tokens.gradientBottom,
    '--flat-button-border-color': border_color,
    '--flat-button-font-color': resting_font_color,
    '--flat-button-pressed-background': border_color,
    '--flat-button-active-font-color': tokens.fontColor,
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
