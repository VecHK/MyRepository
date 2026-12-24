export type AttributeFieldName = string
export type AttributeValueBaseType = string | number | boolean | null
export type AttributeValueType =
  | AttributeValueBaseType
  | AttributeValueType[]
  | { [key: string]: AttributeValueType }
export type Attributes = Record<AttributeFieldName, AttributeValueType>

export const VIEWED_AT = 'viewed_at'
export const MAX_DATE_MS = 8_640_000_000_000_000

export function viewedAt(attributes: Attributes): number | null {
  const value = attributes[VIEWED_AT]
  return typeof value === 'number' && Number.isInteger(value) && Math.abs(value) <= MAX_DATE_MS
    ? value : null
}

export function isAttributeName(name: unknown): name is string {
  return typeof name === 'string' && name.trim() !== '' && !name.includes('\0')
}

export type TagAttributes = Attributes & {
  /** Server-managed count of content Items referencing this tag via item_tags. */
  reference_count: number
}
