import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'

import type { SpineDesign } from '../../src/shared/book-texture'
import { itemID } from '../../src/shared/item'
import SpineRenderer from '../../src/web/views/Bookshelf/SpineRenderer'

const base: SpineDesign = {
  thickness: 52,
  background: '#ffffff',
  layers: [],
}

function render(patch: Partial<SpineDesign> = {}) {
  return renderToStaticMarkup(createElement(SpineRenderer, {
    design: { ...base, ...patch },
    itemId: itemID(873),
  }))
}

test('renders the MR mark and ItemID independently from the design switches', () => {
  const both = render()
  expect(both).toContain('<title>MyRepository</title>')
  expect(both).toContain('ItemID')
  expect(both).toContain('>873<')

  const no_logo = render({ hide_mr_logo: true })
  expect(no_logo).not.toContain('<title>MyRepository</title>')
  expect(no_logo).toContain('ItemID')
  expect(no_logo).toContain('>873<')

  const no_item_id = render({ hide_item_id: true })
  expect(no_item_id).toContain('<title>MyRepository</title>')
  expect(no_item_id).not.toContain('ItemID')
  expect(no_item_id).not.toContain('>873<')

  const neither = render({ hide_mr_logo: true, hide_item_id: true })
  expect(neither).not.toContain('<title>MyRepository</title>')
  expect(neither).not.toContain('ItemID')
  expect(neither).not.toContain('>873<')
})
