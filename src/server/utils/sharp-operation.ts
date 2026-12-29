/** Runs one complete Sharp pipeline and resolves to its result. */
export type SharpOperationRunner = <T>(operation: () => Promise<T>) => Promise<T>

/** Default runner used outside the image worker. */
export const runSharpOperationDirectly: SharpOperationRunner = operation => operation()

/**
 * Wrap each Sharp pipeline with an active-operation count. A book-texture job
 * may run several pipelines at once, so every low-level call is counted.
 */
export function create_reporting_sharp_operation_runner(
  report: (active: number) => void,
): SharpOperationRunner {
  let active = 0
  return async operation => {
    active += 1
    report(active)
    try {
      return await operation()
    } finally {
      active -= 1
      report(active)
    }
  }
}
