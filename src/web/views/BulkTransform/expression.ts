import type { Item } from '../../../shared/item'

type CompiledExpression = (item: Item) => unknown

const expression_cache = new Map<string, CompiledExpression>()

function error_message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function normalize_source(source: string): string {
  const trimmed = source.trim()
  if (trimmed === '') {
    throw new Error('JS 表达式不能为空')
  }
  // A single trailing semicolon is harmless; multiple statements are not an expression.
  return trimmed.replace(/;+\s*$/, '')
}

/**
 * Compile a synchronous JS expression. `$item` is a structured clone of the
 * current Item, so mutating it inside the expression never changes the source.
 * This is trusted client-side code, NOT a sandbox: it runs with the page's
 * privileges and must never be evaluated on the server.
 */
export function compile_bulk_expression(source: string): CompiledExpression {
  const normalized = normalize_source(source)
  const cached = expression_cache.get(normalized)
  if (cached !== undefined) {
    return cached
  }

  let evaluate: (item: Item) => unknown
  try {
    evaluate = new Function(
      '$item',
      `"use strict";\nreturn (${normalized}\n);`,
    ) as (item: Item) => unknown
  } catch (error) {
    throw new Error(`JS 表达式语法错误：${error_message(error)}`)
  }

  const compiled: CompiledExpression = (item: Item) => {
    const item_copy = structuredClone(item)
    let result: unknown
    try {
      result = evaluate(item_copy)
    } catch (error) {
      throw new Error(`JS 表达式执行失败：${error_message(error)}`)
    }
    if (
      result !== null
      && (typeof result === 'object' || typeof result === 'function')
      && typeof (result as { then?: unknown }).then === 'function'
    ) {
      throw new Error('JS 表达式必须同步返回，不能返回 Promise')
    }
    return result
  }

  expression_cache.set(normalized, compiled)
  return compiled
}

export function evaluate_bulk_expression(source: string, item: Item): unknown {
  return compile_bulk_expression(source)(item)
}

export function validate_bulk_expression(source: string): string | null {
  try {
    compile_bulk_expression(source)
    return null
  } catch (error) {
    return error_message(error)
  }
}
