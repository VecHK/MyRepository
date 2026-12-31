import {
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
} from 'react'

import {
  computeLayoutDialogShowPosition,
  type LayoutDialogPoint,
  type LayoutDialogShowRuleScene,
} from '../../utils/layout-dialog-position'
import './LayoutDialog.scss'

const DEFAULT_AUTO_CLOSE_DURATION_MS = 3000
const DEFAULT_AUTO_CLOSE_LABEL = '自动关闭'
const DEFAULT_BODY_GAP_PX = 8
const DEFAULT_YES_LABEL = '确认'
const DEFAULT_NO_LABEL = '取消'

export type { LayoutDialogPoint, LayoutDialogShowRuleScene }

export type LayoutDialogMode = 'absolute' | 'fixed'

export type LayoutDialogShowRule = {
  scene: LayoutDialogShowRuleScene
}

export type LayoutDialogAction =
  | { type: 'yes' }
  | { type: 'no' }
  | { type: 'custom'; node: ReactNode }

export type LayoutDialogActions =
  | { scene: 'auto-close' }
  | {
    scene: 'actions'
    /**
     * `right` lays content and actions out side by side (rename popovers);
     * `bottom` stacks actions below content (delete confirmations).
     * Defaults to `bottom`.
     */
    position?: 'right' | 'bottom'
    actions: Array<LayoutDialogAction>
  }

export type LayoutDialogProps = HTMLAttributes<HTMLDivElement> & {
  /**
   * Positioning mode. `absolute` is relative to the nearest positioned
   * ancestor; `fixed` is relative to the viewport. Defaults to `fixed`.
   */
  mode?: LayoutDialogMode
  /**
   * How the dialog is positioned relative to `anchorPoint`.
   * `center-bottom` puts the bottom center at the point (rename popovers);
   * `show-on-no` puts the center of the no action at the point (delete
   * confirmations).
   */
  showRule?: LayoutDialogShowRule
  /** Viewport/client coordinates used by `showRule`. */
  anchorPoint?: LayoutDialogPoint
  /** Action bar contents, or an auto-close countdown ring. */
  actions?: LayoutDialogActions
  /**
   * Body padding in pixels. This also controls the distance between the
   * body content and its actions. Defaults to `8`.
   */
  bodyGap?: number
  onAction?: (action: 'yes' | 'no') => void
  /** Called after the `auto-close` ring animation completes. */
  onAutoClose?: () => void
  autoCloseDurationMs?: number
  autoCloseLabel?: string
  yesLabel?: string
  noLabel?: string
}

function normalize_auto_close_duration(duration: number | undefined): number {
  if (duration === undefined || !Number.isFinite(duration)) {
    return DEFAULT_AUTO_CLOSE_DURATION_MS
  }
  return Math.max(0, duration)
}

function normalize_body_gap(gap: number): number {
  return Number.isFinite(gap) ? Math.max(0, gap) : DEFAULT_BODY_GAP_PX
}

export const LayoutDialog = forwardRef<HTMLDivElement, LayoutDialogProps>(
  function LayoutDialog({
    mode = 'fixed',
    showRule,
    anchorPoint,
    actions,
    bodyGap = DEFAULT_BODY_GAP_PX,
    onAction,
    onAutoClose,
    autoCloseDurationMs,
    autoCloseLabel = DEFAULT_AUTO_CLOSE_LABEL,
    yesLabel = DEFAULT_YES_LABEL,
    noLabel = DEFAULT_NO_LABEL,
    className,
    style,
    children,
    ...props
  }, ref) {
    if (mode !== 'absolute' && mode !== 'fixed') {
      throw new TypeError('LayoutDialog mode 必须是 absolute 或 fixed')
    }
    if (
      showRule !== undefined
      && showRule.scene !== 'center-bottom'
      && showRule.scene !== 'show-on-no'
    ) {
      throw new TypeError('LayoutDialog showRule scene 必须是 center-bottom 或 show-on-no')
    }
    if (
      actions !== undefined
      && actions.scene !== 'auto-close'
      && actions.scene !== 'actions'
    ) {
      throw new TypeError('LayoutDialog actions scene 必须是 auto-close 或 actions')
    }
    if (
      actions?.scene === 'actions'
      && actions.position !== undefined
      && actions.position !== 'right'
      && actions.position !== 'bottom'
    ) {
      throw new TypeError('LayoutDialog actions position 必须是 right 或 bottom')
    }

    const dialog_ref = useRef<HTMLDivElement | null>(null)
    const [computed_position, setComputedPosition] = useState<{
      left: number
      top: number
      mode: LayoutDialogMode
    } | null>(null)
    const anchor_x = anchorPoint?.x
    const anchor_y = anchorPoint?.y
    const show_scene = showRule?.scene
    const is_auto_positioned = (
      anchor_x !== undefined
      && anchor_y !== undefined
      && show_scene !== undefined
    )
    const is_auto_close = actions?.scene === 'auto-close'
    const auto_close_duration_ms = normalize_auto_close_duration(autoCloseDurationMs)
    const body_gap_px = normalize_body_gap(bodyGap)
    const action_position: 'right' | 'bottom' | undefined = actions === undefined
      ? undefined
      : actions.scene === 'auto-close'
        ? 'bottom'
        : actions.position ?? 'bottom'
    const on_auto_close_ref = useRef(onAutoClose)
    on_auto_close_ref.current = onAutoClose
    const action_signature = actions === undefined
      ? ''
      : actions.scene === 'auto-close'
        ? 'auto-close'
        : `actions:${actions.actions.map(action => action.type).join(',')}`

    const set_dialog_ref = useCallback((node: HTMLDivElement | null) => {
      dialog_ref.current = node
      if (typeof ref === 'function') {
        ref(node)
      } else if (ref !== null) {
        ref.current = node
      }
    }, [ref])

    useLayoutEffect(() => {
      const dialog = dialog_ref.current
      if (
        dialog === null
        || anchor_x === undefined
        || anchor_y === undefined
        || show_scene === undefined
      ) {
        return
      }
      const point = { x: anchor_x, y: anchor_y }
      const scene = show_scene

      function update_position() {
        const current_dialog = dialog_ref.current
        if (current_dialog === null) {
          return
        }
        const panel_rect = current_dialog.getBoundingClientRect()
        const no_slot = current_dialog.querySelector<HTMLElement>(
          '.layout-dialog-action-slot[data-layout-dialog-action="no"]',
        )
        const viewport = {
          width: window.innerWidth,
          height: window.innerHeight,
        }
        const target = computeLayoutDialogShowPosition({
          scene,
          point,
          panel: panel_rect,
          no_action: no_slot?.getBoundingClientRect() ?? null,
          viewport,
        })
        setComputedPosition(current => {
          let next: { left: number; top: number; mode: LayoutDialogMode }
          if (mode === 'absolute' && current !== null && current.mode === 'absolute') {
            // For absolute dialogs, `left/top` are local to the containing
            // block. Move the dialog by the same delta as its viewport target.
            next = {
              left: current.left + target.left - panel_rect.left,
              top: current.top + target.top - panel_rect.top,
              mode,
            }
          } else if (mode === 'absolute') {
            next = {
              left: current_dialog.offsetLeft + target.left - panel_rect.left,
              top: current_dialog.offsetTop + target.top - panel_rect.top,
              mode,
            }
          } else {
            next = { ...target, mode }
          }
          return current !== null
            && current.left === next.left
            && current.top === next.top
            && current.mode === next.mode
            ? current
            : next
        })
      }

      update_position()
      window.addEventListener('resize', update_position)
      window.addEventListener('scroll', update_position, true)
      let observer: ResizeObserver | null = null
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(update_position)
        observer.observe(dialog)
        const no_slot = dialog.querySelector<HTMLElement>(
          '.layout-dialog-action-slot[data-layout-dialog-action="no"]',
        )
        if (no_slot !== null) {
          observer.observe(no_slot)
        }
      }
      return () => {
        window.removeEventListener('resize', update_position)
        window.removeEventListener('scroll', update_position, true)
        observer?.disconnect()
      }
    }, [
      action_position,
      action_signature,
      anchor_x,
      anchor_y,
      body_gap_px,
      mode,
      show_scene,
    ])

    useEffect(() => {
      if (!is_auto_close) {
        return
      }
      const timer = window.setTimeout(() => {
        on_auto_close_ref.current?.()
      }, auto_close_duration_ms)
      return () => window.clearTimeout(timer)
    }, [auto_close_duration_ms, is_auto_close])

    const merged_style: CSSProperties & {
      '--layout-dialog-body-gap': string
    } = {
      ...style,
      // mode 是定位的唯一来源，避免 style.position 让 absolute/fixed 失效。
      position: mode,
      '--layout-dialog-body-gap': `${body_gap_px}px`,
    }
    if (is_auto_positioned) {
      merged_style.visibility = computed_position === null
        ? 'hidden'
        : style?.visibility
      if (computed_position !== null) {
        merged_style.left = computed_position.left
        merged_style.top = computed_position.top
      }
    }

    const className_list = [
      'layout-dialog',
      `layout-dialog--${mode}`,
      show_scene === undefined ? '' : `layout-dialog--${show_scene}`,
      action_position === undefined ? '' : `layout-dialog--actions-${action_position}`,
      className,
    ].filter(Boolean).join(' ')

    function render_action(action: LayoutDialogAction, index: number) {
      if (action.type === 'custom') {
        return (
          <span
            key={`custom-${index}`}
            className="layout-dialog-action-slot"
            data-layout-dialog-action="custom"
          >
            {action.node}
          </span>
        )
      }
      const label = action.type === 'yes' ? yesLabel : noLabel
      return (
        <span
          key={`${action.type}-${index}`}
          className="layout-dialog-action-slot"
          data-layout-dialog-action={action.type}
        >
          <button
            type="button"
            className={`layout-dialog-action-button layout-dialog-action-button--${action.type}`}
            aria-label={label}
            title={label}
            disabled={onAction === undefined}
            onClick={() => onAction?.(action.type)}
          >{action.type === 'yes' ? '✓' : '✕'}</button>
        </span>
      )
    }

    const auto_close_style = {
      '--layout-dialog-auto-close-duration': `${auto_close_duration_ms}ms`,
    } as CSSProperties
    const action_bar = actions === undefined
      ? null
      : (
        <div
          className="layout-dialog-actions"
          data-actions-scene={actions.scene}
        >
          {actions.scene === 'auto-close'
            ? (
              <span
                className="layout-dialog-auto-close"
                role="timer"
                aria-label={autoCloseLabel}
                title={autoCloseLabel}
                style={auto_close_style}
              >
                <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
                  <circle
                    className="layout-dialog-auto-close-track"
                    cx="10"
                    cy="10"
                    r="7.5"
                  />
                  <circle
                    className="layout-dialog-auto-close-progress"
                    cx="10"
                    cy="10"
                    r="7.5"
                    pathLength={1}
                    transform="rotate(-90 10 10)"
                  />
                </svg>
              </span>
            )
            : actions.actions.map(render_action)}
        </div>
      )

    return (
      <div
        {...props}
        ref={set_dialog_ref}
        className={className_list}
        data-mode={mode}
        data-show-rule={show_scene}
        data-actions-scene={actions?.scene}
        data-actions-position={action_position}
        data-body-gap={body_gap_px}
        style={merged_style}
      >
        <div className="layout-dialog-body">{children}</div>
        {action_bar}
      </div>
    )
  },
)

LayoutDialog.displayName = 'LayoutDialog'

export default LayoutDialog
