import {
  itemID,
  type BlobMeta,
  type Item,
  type ItemCover,
  type Item_raw,
} from '../../src/shared/item'

export const ITEM_VIEW_CREATE_DATE = new Date('2026-01-01T00:00:00.000Z')
export const ITEM_VIEW_UPDATE_DATE = new Date('2026-01-02T00:00:00.000Z')

export function makeCover(
  image_id: number,
  width: number,
  height: number,
  blob_id = `cover-${image_id}.avif`,
): ItemCover {
  return { image_id: itemID(image_id), blob_id, width, height }
}

export function makeBlob(
  id: string,
  overrides: Partial<BlobMeta> = {},
): BlobMeta {
  return {
    id,
    size: 10,
    mime: 'image/png',
    width: 100,
    height: 150,
    ...overrides,
  }
}

export function makeItemView(overrides: Partial<Item> = {}): Item {
  return {
    id: itemID(1),
    role: 'entity',
    kind: 'manga',
    title: 'item',
    attributes: {},
    tags: [],
    parent_id: null,
    order_index: null,
    blob_id: null,
    release_date: null,
    create_date: new Date(ITEM_VIEW_CREATE_DATE),
    update_date: new Date(ITEM_VIEW_UPDATE_DATE),
    children: [],
    blob: null,
    cover: null,
    ...overrides,
  }
}

export function makeRawItemView(overrides: Partial<Item_raw> = {}): Item_raw {
  const base = makeItemView()
  return {
    ...base,
    release_date: base.release_date === null
      ? null
      : base.release_date.toISOString(),
    create_date: base.create_date.toISOString(),
    update_date: base.update_date.toISOString(),
    ...overrides,
  }
}

export function toRawItemView(item: Item): Item_raw {
  return {
    ...item,
    release_date: item.release_date === null
      ? null
      : item.release_date.toISOString(),
    create_date: item.create_date.toISOString(),
    update_date: item.update_date.toISOString(),
  }
}
