import { useCallback, useEffect, useMemo } from 'react'
import { Reference } from 'vait'

export function useMounted() {
  const [isMounted, setMounted] = useMemo(() => Reference.tuple(false), [])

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
