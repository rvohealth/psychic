import { OpenapiSchemaArray } from '@rvoh/dream/openapi'

/**
 * @internal
 *
 * Whether a schema's `type` is an array, or a list naming one, such as
 * `['array', 'null']`.
 */
export default function isOpenapiArraySchema(schema: unknown): boolean {
  const type = (schema as Partial<OpenapiSchemaArray> | undefined)?.type as unknown
  return type === 'array' || (Array.isArray(type) && type.includes('array'))
}
