import {
  forwardRef,
  type ButtonHTMLAttributes,
  type CSSProperties,
} from 'react'

import { resolveButtonTheme, type ButtonColorTheme } from './theme'
import './Button.scss'

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  /** `color-theme` is intentionally hyphenated; accept it as an HSL-driven theme. */
  'color-theme'?: ButtonColorTheme
  showShadow?: boolean
  active?: boolean
  hoverCursor?: CSSProperties['cursor']
}

type ButtonStyleWithVariables = CSSProperties & Record<`--button-${string}`, string>

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({
  'color-theme': color_theme = 'normal',
  showShadow = true,
  active = false,
  hoverCursor = 'pointer',
  disabled = false,
  className,
  style,
  type = 'button',
  ...rest
}, ref) {
  const tokens = resolveButtonTheme(color_theme, showShadow)
  const variables: ButtonStyleWithVariables = {
    '--button-gradient-top': tokens.gradientTop,
    '--button-gradient-bottom': tokens.gradientBottom,
    '--button-border-color': tokens.borderColor,
    '--button-font-color': tokens.fontColor,
    '--button-text-shadow': tokens.textShadow,
    '--button-box-shadow': tokens.boxShadow,
    '--button-pressed-shadow': tokens.pressedShadow,
  }
  return (
    <button
      ref={ref}
      {...rest}
      type={type}
      disabled={disabled}
      data-active={active ? 'true' : undefined}
      className={className === undefined ? 'app-button' : `app-button ${className}`}
      style={{
        ...style,
        ...variables,
        cursor: disabled ? 'not-allowed' : hoverCursor,
      }}
    />
  )
})

export type { ButtonColorTheme, HslColor } from './theme'
export default Button
