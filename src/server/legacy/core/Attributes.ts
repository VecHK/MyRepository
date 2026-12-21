import { DefineValidator, v_isObject } from '../utils/my-validator'

export type AttributeFieldName = string
export type AttributeValueBaseType = string | number | boolean | null
export type AttributeValueType =
  | AttributeValueBaseType
  | AttributeValueType[]
  | { [key: string]: AttributeValueType }
export type Attributes = Record<AttributeFieldName, AttributeValueType>

const isAttributeValue = (attr_value: unknown): attr_value is AttributeValueType => {
  if (
    typeof attr_value === 'string' ||
    typeof attr_value === 'number' ||
    typeof attr_value === 'boolean' ||
    attr_value === null
  ) {
    return true
  }
  if (Array.isArray(attr_value)) {
    return attr_value.every(isAttributeValue)
  }
  if (typeof attr_value === 'object' && attr_value !== null) {
    return Object.values(attr_value).every(isAttributeValue)
  }
  return false
}

export const v_isAttributes = DefineValidator<Attributes>('Attributes', [
  v_isObject,
  DefineValidator<Attributes>('Attributes', (attributes) => {
    return Object.keys(attributes).every(attr_name => {
      return isAttributeValue(attributes[attr_name])
    })
  })
])
