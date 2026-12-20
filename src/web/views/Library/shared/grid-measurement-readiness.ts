import { createContext, useContext, useEffect, useId } from 'react'

export type GridMeasurementReadiness = {
  pending: Set<string>
}

export const GridMeasurementReadinessContext = createContext<GridMeasurementReadiness | null>(null)

/**
 * Register an asynchronous layout dependency of a card that is currently
 * mounted in the off-screen Grid measurement container. The measurement
 * controller waits until this set is empty before it commits a row.
 */
export function useGridMeasurementPending(pending: boolean): void {
  const context = useContext(GridMeasurementReadinessContext)
  const id = useId()

  useEffect(() => {
    if (context === null) {
      return
    }
    if (pending) {
      context.pending.add(id)
    } else {
      context.pending.delete(id)
    }
    return () => {
      context.pending.delete(id)
    }
  }, [context, id, pending])
}
