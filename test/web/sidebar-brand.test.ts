import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test } from 'vitest'

import pkg from '../../package.json'
import SideBarView from '../../src/web/views/sidebar'
import SidebarBrand from '../../src/web/views/SidebarBrand'

const ROOT_CLASS = 'sidebar-logo'
const TRUCK_CLASS = 'sidebar-logo-truck'
const WORDMARK_CLASS = 'sidebar-logo-wordmark'
const FADE_GRADIENT_ID = 'sidebar-brand-truck-fade'
const FADE_MASK_ID = 'sidebar-brand-truck-fade-mask'
const TRUCK_VIEW_BOX = '0 0 112 58'
const TRUCK_VIEW_WIDTH = 112
const GRAPHIC_TAGS = [
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polygon',
  'polyline',
  'image',
  'use',
] as const

type OpeningTag = {
  tag: string
  html: string
  attributes: Record<string, string>
  index: number
}

type ElementSpan = {
  start: number
  end: number
  html: string
}

// Parses opening-tag attributes instead of matching literal tag strings, so
// attribute order and self-closing tag differences in SSR output do not matter.
function attributes_of(opening_tag: string): Record<string, string> {
  const attributes: Record<string, string> = {}
  for (const match of opening_tag.matchAll(/\s([a-zA-Z_:][\w:.-]*)="([^"]*)"/g)) {
    attributes[match[1]] = match[2]
  }
  return attributes
}

function opening_tags(html: string, tag_name: string): OpeningTag[] {
  const pattern = new RegExp(`<${tag_name}\\b[^>]*>`, 'g')
  return [...html.matchAll(pattern)].map(match => ({
    tag: tag_name,
    html: match[0],
    attributes: attributes_of(match[0]),
    index: match.index ?? 0,
  }))
}

function classes_of(tag: OpeningTag): string[] {
  return (tag.attributes.class ?? '').split(/\s+/).filter(Boolean)
}

function tags_with_class(html: string, tag_name: string, class_name: string): OpeningTag[] {
  return opening_tags(html, tag_name).filter(tag => classes_of(tag).includes(class_name))
}

function tags_with_id(html: string, tag_name: string, id: string): OpeningTag[] {
  return opening_tags(html, tag_name).filter(tag => tag.attributes.id === id)
}

function single_tag(tags: OpeningTag[], description: string): OpeningTag {
  if (tags.length !== 1) {
    throw new Error(`expected exactly one ${description}, found ${tags.length}`)
  }
  return tags[0]
}

// Returns the full markup of one element, including descendants, by tracking
// nesting of the same tag name.
function element_span(html: string, opening: OpeningTag): ElementSpan {
  const pattern = new RegExp(`<${opening.tag}\\b[^>]*>|</${opening.tag}>`, 'g')
  pattern.lastIndex = opening.index
  let depth = 0
  let match: RegExpExecArray | null
  while ((match = pattern.exec(html)) !== null) {
    depth += match[0].startsWith('</') ? -1 : 1
    if (depth === 0) {
      const end = match.index + match[0].length
      return { start: opening.index, end, html: html.slice(opening.index, end) }
    }
  }
  throw new Error(`unterminated <${opening.tag}> at offset ${opening.index}`)
}

function count_graphics(html: string): number {
  return GRAPHIC_TAGS.reduce((total, tag_name) => total + opening_tags(html, tag_name).length, 0)
}

function brand_parts(html: string) {
  const root = single_tag(tags_with_class(html, 'div', ROOT_CLASS), `.${ROOT_CLASS}`)
  const truck = single_tag(tags_with_class(html, 'svg', TRUCK_CLASS), `svg.${TRUCK_CLASS}`)
  const wordmark = single_tag(tags_with_class(html, 'div', WORDMARK_CLASS), `.${WORDMARK_CLASS}`)
  return {
    root,
    root_span: element_span(html, root),
    truck,
    truck_span: element_span(html, truck),
    wordmark,
    wordmark_span: element_span(html, wordmark),
  }
}

function render_brand(): string {
  return renderToStaticMarkup(createElement(SidebarBrand)).replace(/<!-- -->/g, '')
}

describe('SidebarBrand truck artwork', () => {
  test('is a decorative inline SVG with the truck viewBox', () => {
    const html = render_brand()
    const { truck, truck_span } = brand_parts(html)

    expect(opening_tags(html, 'svg')).toHaveLength(1)
    expect(classes_of(truck)).toContain(TRUCK_CLASS)
    expect(truck.attributes['aria-hidden']).toBe('true')
    expect(truck.attributes.focusable).toBe('false')
    expect(truck.attributes.viewBox).toBe(TRUCK_VIEW_BOX)
    expect(truck.attributes.role).toBeUndefined()
    expect(truck.attributes['aria-label']).toBeUndefined()
    expect(truck.attributes['aria-labelledby']).toBeUndefined()
    expect(truck_span.html).not.toMatch(/<(?:title|desc)\b/i)
    expect(truck_span.html).not.toMatch(/\b(?:alt|aria-label|aria-labelledby|role)=/i)
  })

  test('does not render images or external resources', () => {
    const html = render_brand()

    expect(html).not.toMatch(/<img\b/i)
    expect(html).not.toMatch(/<(?:image|foreignObject|script|iframe|object|embed)\b/i)
    expect(html).not.toMatch(/\b(?:src|href|xlink:href|srcset)=/i)
    expect(html).not.toMatch(/https?:\/\//i)
    expect(html).not.toMatch(/\bdata:/i)

    // Every url(...) reference must point at an in-document fragment.
    const url_references = [...html.matchAll(/url\(([^)]+)\)/g)].map(match => (
      match[1].trim().replace(/^['"]|['"]$/g, '')
    ))
    expect(url_references.length).toBeGreaterThan(0)
    for (const reference of url_references) {
      expect(reference.startsWith('#')).toBe(true)
    }
  })
})

describe('SidebarBrand wordmark', () => {
  test('renders MyRepository with the package version inside the wordmark', () => {
    const html = render_brand()
    const { wordmark, wordmark_span } = brand_parts(html)

    expect(classes_of(wordmark)).toContain(WORDMARK_CLASS)
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+/)

    const version_tag = single_tag(
      tags_with_class(html, 'span', 'logo-version'),
      'span.logo-version',
    )
    const version_span = element_span(html, version_tag)
    expect(version_span.start).toBeGreaterThan(wordmark_span.start)
    expect(version_span.end).toBeLessThan(wordmark_span.end)
    expect(version_span.html.replace(/<[^>]*>/g, '')).toBe(`v${pkg.version}`)

    const wordmark_text = wordmark_span.html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()
    expect(wordmark_text).toBe(`MyRepository v${pkg.version}`)

    // The decorative truck contributes no visible/alt text of its own.
    const visible_text = html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()
    expect(visible_text).toBe(`MyRepository v${pkg.version}`)
  })

  test('keeps the truck SVG before the wordmark inside .sidebar-logo', () => {
    const html = render_brand()
    const { root_span, truck_span, wordmark_span } = brand_parts(html)

    expect(root_span.start).toBe(0)
    expect(root_span.end).toBe(html.length)
    expect(truck_span.start).toBeGreaterThan(root_span.start)
    expect(wordmark_span.start).toBeGreaterThanOrEqual(truck_span.end)
    expect(wordmark_span.start).toBeLessThan(wordmark_span.end)
    expect(wordmark_span.end).toBeLessThanOrEqual(root_span.end)
    expect(root_span.html).toContain(truck_span.html)
    expect(root_span.html).toContain(wordmark_span.html)
  })
})

describe('SidebarBrand fade mask', () => {
  test('defines a top-to-bottom fade gradient whose opacity drops from 1 to 0', () => {
    const html = render_brand()
    const svg = brand_parts(html).truck_span.html

    const defs = single_tag(opening_tags(svg, 'defs'), '<defs>')
    const defs_span = element_span(svg, defs)
    const gradient = single_tag(
      tags_with_id(svg, 'linearGradient', FADE_GRADIENT_ID),
      `linearGradient#${FADE_GRADIENT_ID}`,
    )
    expect(gradient.index).toBeGreaterThan(defs_span.start)
    expect(gradient.index).toBeLessThan(defs_span.end)

    // x1 === x2 and y1 < y2 means the gradient runs straight from top to bottom.
    expect(gradient.attributes.x1).toBe('0')
    expect(gradient.attributes.y1).toBe('0')
    expect(gradient.attributes.x2).toBe('0')
    expect(gradient.attributes.y2).toBe('1')
    expect(gradient.attributes.x1).toBe(gradient.attributes.x2)
    expect(Number(gradient.attributes.y2)).toBeGreaterThan(Number(gradient.attributes.y1))

    const gradient_span = element_span(svg, gradient)
    const stops = opening_tags(gradient_span.html, 'stop')
    expect(stops.length).toBeGreaterThanOrEqual(3)
    const offsets = stops.map(stop => Number(stop.attributes.offset))
    const opacities = stops.map(stop => Number(stop.attributes['stop-opacity']))

    expect(offsets[0]).toBe(0)
    expect(offsets[offsets.length - 1]).toBe(1)
    expect(opacities[0]).toBe(1)
    expect(opacities[opacities.length - 1]).toBe(0)
    for (const stop of stops) {
      expect(stop.attributes['stop-color']).toBeDefined()
      expect(Number.isFinite(Number(stop.attributes['stop-opacity']))).toBe(true)
    }
    for (let index = 1; index < stops.length; index += 1) {
      expect(offsets[index]).toBeGreaterThan(offsets[index - 1])
      expect(opacities[index]).toBeLessThanOrEqual(opacities[index - 1])
    }
    // The fade is gradual rather than a hard opacity jump.
    expect(opacities.some(opacity => opacity > 0 && opacity < 1)).toBe(true)
  })

  test('wraps every truck graphic in a group using the fade mask', () => {
    const html = render_brand()
    const svg = brand_parts(html).truck_span.html

    const defs = single_tag(opening_tags(svg, 'defs'), '<defs>')
    const defs_span = element_span(svg, defs)
    const mask = single_tag(tags_with_id(svg, 'mask', FADE_MASK_ID), `mask#${FADE_MASK_ID}`)
    expect(mask.index).toBeGreaterThan(defs_span.start)
    expect(mask.index).toBeLessThan(defs_span.end)

    const mask_span = element_span(svg, mask)
    const mask_rects = opening_tags(mask_span.html, 'rect')
    expect(mask_rects.length).toBeGreaterThan(0)
    expect(mask_rects.some(rect => rect.attributes.fill === `url(#${FADE_GRADIENT_ID})`)).toBe(true)

    const masked_groups = opening_tags(svg, 'g').filter(
      group => group.attributes.mask === `url(#${FADE_MASK_ID})`,
    )
    expect(masked_groups.length).toBeGreaterThan(0)
    const masked_group_spans = masked_groups.map(group => element_span(svg, group))
    for (const group_span of masked_group_spans) {
      expect(group_span.start).toBeGreaterThanOrEqual(defs_span.end)
    }
    const masked_graphics = masked_group_spans.reduce(
      (total, group_span) => total + count_graphics(group_span.html),
      0,
    )
    expect(masked_graphics).toBeGreaterThan(0)

    // No truck shape may sit outside the masked group(s) (defs only holds the
    // gradient and mask definitions themselves).
    const outside_defs = svg.slice(0, defs_span.start) + svg.slice(defs_span.end)
    let outside_masked = outside_defs
    for (const group_span of masked_group_spans) {
      outside_masked = outside_masked.replace(group_span.html, '')
    }
    expect(count_graphics(outside_masked)).toBe(0)
    expect(masked_graphics).toBe(count_graphics(outside_defs))
  })
})

describe('SidebarBrand truck direction', () => {
  test('shows a right-facing truck without a mirroring transform', () => {
    const html = render_brand()
    const { truck, truck_span } = brand_parts(html)
    const svg = truck_span.html

    // Reject horizontal mirroring on the root SVG or any nested transform.
    expect(truck.attributes.transform).toBeUndefined()
    expect(truck.attributes.style ?? '').not.toMatch(/(?:scale|scaleX)\(\s*-/i)
    const transforms = [...svg.matchAll(/\btransform="([^"]*)"/g)].map(match => match[1])
    for (const transform of transforms) {
      expect(transform).not.toMatch(/(?:scale|scaleX|matrix)\(\s*-/i)
    }
    expect(svg).not.toMatch(/scaleX\(\s*-/i)

    // The amber headlight rect is the front of the truck; the large light-blue
    // rect is the cargo box. The headlight must sit to the right of the cargo.
    const cargo = single_tag(
      opening_tags(svg, 'rect').filter(rect => rect.attributes.fill?.toLowerCase() === '#dcebf5'),
      'cargo box rect',
    )
    const headlight = single_tag(
      opening_tags(svg, 'rect').filter(rect => rect.attributes.fill?.toLowerCase() === '#f5c45a'),
      'headlight rect',
    )
    const cargo_right = Number(cargo.attributes.x) + Number(cargo.attributes.width)
    const headlight_x = Number(headlight.attributes.x)
    const headlight_width = Number(headlight.attributes.width)

    expect(Number.isFinite(cargo_right)).toBe(true)
    expect(Number.isFinite(headlight_x)).toBe(true)
    expect(Number.isFinite(headlight_width)).toBe(true)
    expect(headlight_x).toBeGreaterThan(cargo_right)
    expect(headlight_x).toBeGreaterThan(TRUCK_VIEW_WIDTH / 2)
    expect(headlight_x + headlight_width).toBeLessThanOrEqual(TRUCK_VIEW_WIDTH)
  })
})

describe('sidebar brand integration', () => {
  test('SideBarView renders the brand lockup before the navigation slot', () => {
    const html = renderToStaticMarkup(createElement(SideBarView, {
      query_views: createElement('nav', { 'data-testid': 'sidebar-nav-stub' }),
      onSubmitTags: () => {},
      onDeleteTags: () => {},
      onUpdateTag: () => {},
      content_policy: 'off',
      on_content_policy_change: () => {},
      content_policy_unavailable: true,
    })).replace(/<!-- -->/g, '')

    const { root_span, truck_span, wordmark_span } = brand_parts(html)
    const nav_index = html.indexOf('<nav data-testid="sidebar-nav-stub"')

    expect(root_span.start).toBeGreaterThan(0)
    expect(nav_index).toBeGreaterThanOrEqual(root_span.end)
    expect(truck_span.start).toBeGreaterThan(root_span.start)
    expect(wordmark_span.start).toBeGreaterThanOrEqual(truck_span.end)
    expect(wordmark_span.end).toBeLessThan(root_span.end)
  })
})
