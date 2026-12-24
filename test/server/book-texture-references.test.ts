import { itemID } from '../../src/server/legacy/core/Item'
import type { Item } from '../../src/server/legacy/core/Item'
import {
  collectReferencedFileIdTable,
  createItemPool,
} from '../../src/server/legacy/core/ItemPool'
import { runValidator } from '../../src/server/legacy/utils/my-validator'
import { v_isAttributes } from '../../src/server/legacy/core/Attributes'
import type { BookTextureConfigV2 } from '../../src/shared/book-texture'

function item(id: number, attributes: Item['attributes']): Item {
  return {
    id: itemID(id),
    title: `item-${id}`,
    tags: [],
    attributes,
    cover: null,
    original: null,
    cover_width: 0,
    cover_height: 0,
    parent: null,
    release_date: null,
    create_date: new Date(),
    update_date: new Date(),
  }
}

const v2: BookTextureConfigV2 = {
  version: 2,
  mode: 'complete',
  sources: [{
    file_id: 'source.jpg' as any,
    width: 1000,
    height: 1500,
    crop: { x: 0, y: 0, width: 1, height: 1 },
  }],
  crop: { center_x: 0.5, spine_width: 0.08, face_width: 0.42 },
  assets: {
    faces: {
      left: { file_id: 'left.avif' as any, width: 500, height: 1440 },
      spine: { file_id: 'spine.avif' as any, width: 80, height: 1440 },
      right: { file_id: 'right.avif' as any, width: 500, height: 1440 },
    },
    thumbs: {
      left: { file_id: 'left-thumb.avif' as any, width: 480, height: 768 },
      right: { file_id: 'right-thumb.avif' as any, width: 480, height: 768 },
    },
  },
}

test('attributes validator accepts nested JSON objects', () => {
  expect(runValidator(v_isAttributes, { book_texture: v2 })).toBeUndefined()
  expect(runValidator(v_isAttributes, {
    book_texture: { version: 2, invalid: () => undefined },
  })).toBeTypeOf('string')
})

test('book texture source and asset files are protected from cleanup', () => {
  const pool = createItemPool([
    item(1, { book_texture: v2 }),
    item(3, {
      book_texture: {
        version: 2, mode: 'custom-spine', sources: v2.sources,
        assets: { kind: 'single', faces: { front: v2.assets.faces.left }, thumbs: { front: v2.assets.thumbs.left } },
        spine_design: {
          background: '#222222', mark_color: '#abcdef', thickness: 32,
          layers: [{
            kind: 'image', clip_shape: 'circle', x: 0.5, y: 0.4, width: 0.75,
            source: { ...v2.sources[0], file_id: 'avatar-only.png', crop: { x: 0.1, y: 0.2, width: 0.3, height: 0.2 } },
          }],
        },
      },
    }),
    item(4, {
      book_texture: {
        version: 2, mode: 'no-spine', sources: v2.sources,
        assets: { kind: 'single', faces: { front: v2.assets.faces.left }, thumbs: { front: v2.assets.thumbs.left } },
        spine_design: {
          background: '#222222', thickness: 32,
          layers: [{
            kind: 'image', clip_shape: 'square', x: 0.5, y: 0.5, width: 0.5,
            source: { ...v2.sources[0], file_id: 'legacy-spine-art.png', crop: { x: 0, y: 0, width: 1, height: 1 } },
          }],
        },
      },
    }),
    item(2, {
      book_texture: {
        version: 1,
        mode: 'no-spine',
        front_file_id: 'legacy-front.jpg',
        back_file_id: 'legacy-back.jpg',
        image_width: 500,
        image_height: 700,
      },
    }),
  ])
  const table = collectReferencedFileIdTable(pool)
  expect(new Set(table.book_texture)).toEqual(new Set([
    'source.jpg',
    'left.avif',
    'spine.avif',
    'right.avif',
    'left-thumb.avif',
    'right-thumb.avif',
    'legacy-front.jpg',
    'legacy-back.jpg',
    'avatar-only.png',
    'legacy-spine-art.png',
  ]))
})
