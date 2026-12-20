import type { GridMeasurementReadiness } from './grid-measurement-readiness'

function next_frame(): Promise<void> {
  return new Promise(resolve => {
    window.requestAnimationFrame(() => resolve())
  })
}

function wait_for_image(image: HTMLImageElement): Promise<void> {
  if (image.complete) {
    return image.naturalWidth > 0
      ? image.decode().catch(() => undefined)
      : Promise.resolve()
  }
  return new Promise<void>(resolve => {
    const finish = () => {
      image.removeEventListener('load', finish)
      image.removeEventListener('error', finish)
      resolve()
    }
    image.addEventListener('load', finish)
    image.addEventListener('error', finish)
  }).then(() => (
    image.naturalWidth > 0 ? image.decode().catch(() => undefined) : undefined
  ))
}

/**
 * Wait until every image/font/registered async cover in the measurement host
 * has settled and the measured row heights have not changed across consecutive
 * animation frames. A fixed timeout is deliberately not used as a completion
 * signal: an unresolved asset keeps the placeholder in place until it settles.
 */
export async function wait_for_grid_measurement(
  host: HTMLElement,
  readiness: GridMeasurementReadiness,
  is_cancelled: () => boolean,
): Promise<number[] | null> {
  let previous_snapshot: string | null = null
  let stable_frames = 0

  while (!is_cancelled()) {
    const images = Array.from(host.querySelectorAll<HTMLImageElement>('img'))
    await Promise.all(images.map(wait_for_image))
    if (is_cancelled()) {
      return null
    }
    if (document.fonts !== undefined) {
      await document.fonts.ready
    }
    if (is_cancelled()) {
      return null
    }
    await next_frame()
    if (is_cancelled()) {
      return null
    }

    const image_snapshot = Array.from(
      host.querySelectorAll<HTMLImageElement>('img'),
    ).map(image => (
      `${image.currentSrc || image.src}|${image.complete}|${image.naturalWidth}x${image.naturalHeight}`
    )).join('\n')
    const row_nodes = Array.from(
      host.querySelectorAll<HTMLElement>('[data-grid-measure-row]'),
    )
    const heights = row_nodes.map(node => node.getBoundingClientRect().height)
    const snapshot = `${readiness.pending.size}|${image_snapshot}|${heights.join(',')}`

    if (snapshot === previous_snapshot) {
      stable_frames += 1
    } else {
      stable_frames = 0
      previous_snapshot = snapshot
    }
    if (stable_frames >= 2) {
      return heights
    }
  }
  return null
}
