import { useCallback, useEffect, useMemo } from 'react'
import { Memo } from 'vait/legacy'

export function useMounted() {
  const [isMounted, setMounted] = useMemo(() => Memo(false), [])

  useEffect(() => {
    setMounted(true)
    return () => setMounted(false)
  }, [setMounted])

  return [
    isMounted,
    useCallback(function safeExecute<A, R>(fn: (...args: A[]) => R) {
      return (...args: A[]) => {
        if (isMounted()) fn(...args)
      }
    }, [isMounted])
  ] as const
}
