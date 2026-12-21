export type AttributeFieldName = string
export type AttributeValueBaseType = string | number | boolean | null
export type AttributeValueType =
  | AttributeValueBaseType
  | AttributeValueType[]
  | { [key: string]: AttributeValueType }
export type Attributes = Record<AttributeFieldName, AttributeValueType>

export type TagAttributes = Attributes & {
  /** Server-managed count of content Items referencing this tag via item_tags. */
  reference_count: number
}
