import {
  INK_COLOR_OPTIONS,
  PAGE_BACKGROUND_OPTIONS,
  getInkPalette,
  getPageBackgroundPalette,
  getPageFilterId,
  shouldApplyReaderColor,
} from './reader-color'

const RGB_CHANNEL_INDICES = [0, 1, 2] as const

export default function ReaderColorFilters() {
  return (
    <svg
      className="manga-color-filters"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        {PAGE_BACKGROUND_OPTIONS.flatMap(background => (
          INK_COLOR_OPTIONS.map(ink => {
            if (!shouldApplyReaderColor(background.value, ink.value)) {
              return null
            }
            const paper = getPageBackgroundPalette(background.value)
            const ink_palette = getInkPalette(ink.value)
            return (
              <filter
                key={getPageFilterId(background.value, ink.value)}
                id={getPageFilterId(background.value, ink.value)}
                colorInterpolationFilters="sRGB"
              >
                <feColorMatrix type="saturate" values="0" />
                <feComponentTransfer>
                  {RGB_CHANNEL_INDICES.map(channel => {
                    const Component = channel === 0
                      ? 'feFuncR'
                      : channel === 1
                        ? 'feFuncG'
                        : 'feFuncB'
                    return (
                      <Component
                        key={Component}
                        type="linear"
                        slope={paper.paper_rgb[channel] - ink_palette.rgb[channel]}
                        intercept={ink_palette.rgb[channel]}
                      />
                    )
                  })}
                </feComponentTransfer>
              </filter>
            )
          })
        ))}
      </defs>
    </svg>
  )
}
