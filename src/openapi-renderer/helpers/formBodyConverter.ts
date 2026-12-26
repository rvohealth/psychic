import { ValidateFunction } from 'ajv'
import decimalNumber from '../../helpers/decimalNumber.js'
import isObject from '../../helpers/isObject.js'
import {
  createSchemaCompiler,
  createValidator,
  ValidateOpenapiSchemaOptions,
} from '../../helpers/validateOpenApiSchema.js'

export type FormBodyConverter = (body: object) => object

type Accepts = (schema: object, value: unknown) => boolean

// the keywords that say where a type is declared
interface DeclaringSchema {
  $ref?: string
  allOf?: unknown[]
  anyOf?: unknown[]
  oneOf?: unknown[]
  type?: string | string[]
  properties?: Record<string, unknown>
  additionalProperties?: unknown
  items?: unknown
}

/**
 * @internal
 *
 * Builds the function that turns a parsed form, whose values are all text,
 * into the body the same request would have as JSON: each value in the type
 * its schema declares.
 *
 * It refuses nothing. A value that does not fit its declared type stays text,
 * and the others are still converted; whether that is a 400 is left to request
 * validation, which checks the converted body exactly as it checks JSON.
 *
 * It follows the schema down through the form, converting each text where the
 * schema gives its type. Only two things depend on more than the type, and for
 * those it asks AJV, with the options request validation uses: which branch of
 * an `anyOf` or `oneOf` the value fits, and whether a blank value fits as
 * text. AJV stops at the first keyword that fails, so a `pattern` never runs
 * on text longer than the `maxLength` beside it, as it never does for JSON.
 *
 * @param schema - the request body's schema
 * @param components - what the schema's `$ref`s resolve against
 * @param ajvOptions - the options request validation compiles this schema with
 * @param wrapBareValue - turns a bare value into a one-element array when the schema given is an array
 */
export default function formBodyConverter({
  schema: bodySchema,
  components,
  ajvOptions,
  wrapBareValue,
}: {
  schema: object
  components: object
  ajvOptions: ValidateOpenapiSchemaOptions
  wrapBareValue: (value: string, schema: object) => unknown
}): FormBodyConverter {
  const root = { ...bodySchema, components }
  // compiled only so that a body that does not compile is refused here, at
  // boot, and not by the first form
  createValidator(root, ajvOptions)

  const accepts = schemaAcceptance(components, ajvOptions)

  // What each schema made of each object and array in a form. The branches of
  // unions inside unions lead to the same pair again and again, and the work
  // would double with each level without this.
  const conversions = new WeakMap<object, Map<object, unknown>>()

  /**
   * @param depth - how far into the body the value is: 0 for the body itself, 1 for one of its own properties
   */
  function convert(value: unknown, schema: unknown, depth: number): unknown {
    if (!isObject(schema)) return value
    if (typeof value !== 'object' || value === null) return convertBySchema(value, schema as object, depth)

    const bySchema = conversions.get(value) ?? new Map<object, unknown>()
    conversions.set(value, bySchema)
    if (!bySchema.has(schema as object))
      bySchema.set(schema as object, convertBySchema(value, schema as object, depth))
    return bySchema.get(schema as object)
  }

  function convertBySchema(value: unknown, schema: DeclaringSchema, depth: number): unknown {
    const { $ref, allOf = [], anyOf, oneOf } = schema

    let converted = convertByType(value, schema, depth)
    // each of these applies on its own, to whatever the others leave as text
    if ($ref) converted = convert(converted, resolveRef($ref, root), depth)
    for (const part of allOf) converted = convert(converted, part, depth)
    if (anyOf) converted = convertByBranch(converted, anyOf, depth)
    if (oneOf) converted = convertByBranch(converted, oneOf, depth)
    return converted
  }

  function convertByType(value: unknown, schema: DeclaringSchema, depth: number): unknown {
    // Only the body's own properties are wrapped, and only text is: the form
    // parser turns a list of more than 20 items into an object, which wrapped
    // would pass for a list of one
    const wrapped = depth === 1 && typeof value === 'string' ? wrapBareValue(value, schema) : value
    if (typeof wrapped === 'string') return convertText(wrapped, schema, accepts)

    return mapChildren(wrapped, (child, key) => convert(child, childSchema(schema, key), depth + 1))
  }

  /**
   * Converts a value by the branches of an `anyOf` or `oneOf` that take it,
   * each tried on the value as it was, not on what a branch that does not take
   * it made of it.
   *
   * The branches that take the text as it is come first, and what one branch
   * takes stays something it takes: `007` for an integer or text stays `007`,
   * whichever is declared first. Within that, every branch that fits converts
   * the fields it declares, as each of them describes the value.
   */
  function convertByBranch(value: unknown, declaredBranches: unknown[], depth: number): unknown {
    const branches = declaredBranches.filter(isObject) as object[]
    const fitting = branches.filter(branch => accepts(branch, value))

    let converted = value
    for (const branch of branches) {
      if (fitting.includes(branch)) continue

      const candidate = convert(converted, branch, depth)
      if ([branch, ...fitting].every(each => accepts(each, candidate))) {
        converted = candidate
        fitting.push(branch)
      }
    }
    if (fitting.length) return converted

    // No branch takes the value as a whole, so a field in it does not fit. The
    // others are still converted, each by what the branches declare for it.
    return mapChildren(value, (child, key) =>
      convert(child, { anyOf: childSchemas(branches, key, root) }, depth + 1),
    )
  }

  return body => convert(body, root, 0) as object
}

/**
 * The value of a text in the type its schema declares, or the text when it is
 * not one of that type.
 */
function convertText(text: string, schema: DeclaringSchema, accepts: Accepts): unknown {
  const types = [schema.type].flat()

  if (types.includes('string')) {
    // A blank field stands for null only where an empty string does not fit,
    // as in a nullable date or enum
    const blankIsNull = text === '' && types.includes('null') && !accepts(schema, '') && accepts(schema, null)
    return blankIsNull ? null : text
  }

  if (types.includes('null') && text === '') return null
  if (types.includes('boolean') && (text === 'true' || text === 'false')) return text === 'true'

  if (types.includes('number') || types.includes('integer')) {
    const number = decimalNumber(text.trim())
    if (number !== undefined && (types.includes('number') || Number.isInteger(number))) return number
  }

  return text
}

/**
 * Whether request validation takes a value for a schema within the body, each
 * schema compiled the first time it is asked about.
 */
function schemaAcceptance(components: object, ajvOptions: ValidateOpenapiSchemaOptions): Accepts {
  const validators = new WeakMap<object, ValidateFunction>()
  let compile: ReturnType<typeof createSchemaCompiler> | undefined

  return (schema, value) => {
    compile ??= createSchemaCompiler({
      ...ajvOptions,
      allErrors: false,
      // these check the declaration, which was done on the whole body: a
      // schema on its own may lack a `type` that the one around it gives
      strictTypes: false,
      strictTuples: false,
      strictRequired: false,
    })

    const validator =
      validators.get(schema) ??
      // as a branch, where AJV fills in no defaults, which is how the body has it
      compile({ anyOf: [schema], components })
    validators.set(schema, validator)

    // a copy, since the app's options may have AJV remove properties from it
    return validator(structuredClone(value))
  }
}

/**
 * An array or object with each item or property replaced, and any other value
 * as it is, as is one where nothing changes, so that it is known again. The key
 * is undefined for an item.
 */
function mapChildren(value: unknown, replace: (child: unknown, key: string | undefined) => unknown): unknown {
  if (typeof value !== 'object' || value === null) return value

  const isArray = Array.isArray(value)
  const entries = Object.entries(value).map(([key, child]) => {
    const replaced = replace(child, isArray ? undefined : key)
    return { key, replaced, changed: replaced !== child }
  })

  if (!entries.some(({ changed }) => changed)) return value
  if (isArray) return entries.map(({ replaced }) => replaced)
  return Object.fromEntries(entries.map(({ key, replaced }) => [key, replaced]))
}

/**
 * What a schema itself declares for a property, or for an item when there is no key.
 */
function childSchema(schema: DeclaringSchema, key: string | undefined): unknown {
  if (key === undefined) return schema.items

  const { properties = {}, additionalProperties } = schema
  return Object.hasOwn(properties, key) ? properties[key] : additionalProperties
}

/**
 * Everything declared for a property, or for an item, by the schemas given and
 * those they are made of.
 */
function childSchemas(schemas: object[], key: string | undefined, root: object): unknown[] {
  // a Set also gives a loop over it what the loop adds
  const all = new Set<unknown>(schemas)
  for (const schema of all) {
    const { $ref, allOf = [], anyOf = [], oneOf = [] } = (schema ?? {}) as DeclaringSchema
    if ($ref) all.add(resolveRef($ref, root))
    for (const part of [...allOf, ...anyOf, ...oneOf]) all.add(part)
  }

  return [...new Set([...all].map(schema => childSchema((schema ?? {}) as DeclaringSchema, key)))]
}

function resolveRef($ref: string, root: object): unknown {
  return $ref
    .replace(/^#\//, '')
    .split('/')
    .reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], root)
}
