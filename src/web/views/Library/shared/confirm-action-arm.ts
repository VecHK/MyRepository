import { useEffect, useRef, useState } from 'react'
import { Timer, type Timer as VaitTimer } from 'vait'

export const CONFIRM_ACTION_ARM_DELAY_MS = 500

/**
 * Keeps a confirmation control inert for a short time after a popover becomes
 * visible. The displayed state is intentionally not a native `disabled`: the
 * confirm button can keep its initial focus while still ignoring accidental
 * clicks. A protected confirm attempt restarts that delay.
 */
export function useConfirmActionArm(
  visible: boolean,
  reset_key: string,
): { is_armed: boolean; restart: () => void } {
  const [armed_key, setArmedKey] = useState<string | null>(null)
  const timer_ref = useRef<VaitTimer | null>(null)

  useEffect(() => {
    setArmedKey(null)
    if (!visible) {
      timer_ref.current?.cancel()
      timer_ref.current = null
      return
    }

    const timer = Timer(Date.now, () => {
      if (timer_ref.current === timer) {
        timer_ref.current = null
      }
      setArmedKey(reset_key)
    })
    timer_ref.current = timer
    timer.reset(CONFIRM_ACTION_ARM_DELAY_MS)
    return () => {
      timer.cancel()
      if (timer_ref.current === timer) {
        timer_ref.current = null
      }
    }
  }, [visible, reset_key])

  function restart() {
    const timer = timer_ref.current
    if (!visible || armed_key === reset_key || timer === null) {
      return
    }
    timer.cancel()
    timer.reset(CONFIRM_ACTION_ARM_DELAY_MS)
  }

  return {
    is_armed: visible && armed_key === reset_key,
    restart,
  }
}
