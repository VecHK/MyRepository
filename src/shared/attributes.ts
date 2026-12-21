export type AttributeFieldName = string
export type AttributeValueBaseType = string | number | boolean | null
export type AttributeValueType =
  | AttributeValueBaseType
  | AttributeValueType[]
  | { [key: string]: AttributeValueType }
export type Attributes = Record<AttributeFieldName, AttributeValueType>
