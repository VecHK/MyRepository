import { useEffect, useState } from 'react'

export const CONFIRM_ACTION_ARM_DELAY_MS = 500

/**
 * Keeps a confirmation control inert for a short time after a popover becomes
 * visible. The displayed state is intentionally not a native `disabled`: the
 * confirm button can keep its initial focus while still ignoring accidental
 * clicks.
 */
export function useConfirmActionArm(
  visible: boolean,
  reset_key: string,
): boolean {
  const [armed_key, setArmedKey] = useState<string | null>(null)

  useEffect(() => {
    if (!visible) {
      setArmedKey(null)
      return
    }
    setArmedKey(null)
    const timer = window.setTimeout(() => {
      setArmedKey(reset_key)
    }, CONFIRM_ACTION_ARM_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [visible, reset_key])

  return visible && armed_key === reset_key
}
