import { Dream } from '@rvoh/dream'
import { DreamSerializerBuilder, ObjectSerializerBuilder } from '@rvoh/dream/system'
import { SerializerRendererOpts } from '@rvoh/dream/types'

/**
 * @internal
 *
 * A Dream model or view model found in response data, with its path inside
 * that data (e.g. `results[0].user`; empty when it is the data itself).
 */
export interface UnrenderedResponseValue {
  path: string
  value: object
}

/**
 * @internal
 *
 * Renders every serializer builder in the data, whether it is the data
 * itself or nested at any depth inside plain objects and arrays, with the
 * given passthrough and render options, so the builder itself (including
 * every field of its underlying data) is never sent as a response body.
 * Each builder's rendered output is walked in turn, as the data is.
 * The data given is not changed: a plain object or array holding a builder
 * is copied, and anything holding none is returned as is.
 *
 * A Dream model, or a view model (an object other than a plain object or
 * array with truthy `serializers`), found in the data, in a builder's
 * rendered output or held by another class instance is not rendered: the
 * first one found is returned as `unrendered`, for the caller to refuse.
 *
 * Builders are rendered only inside plain objects and arrays. A class
 * instance without a `toJSON` function, which JSON-encoding sends as its own
 * enumerable keys, is searched through those keys for a model or view
 * model, but is returned untouched, as is everything it holds. A value with
 * a `toJSON` function, such as a `Date`, `DateTime`, `CalendarDate` or
 * `ClockTime`, is neither searched nor changed.
 */
export default function renderSerializerBuilders(
  data: unknown,
  passthrough: object = {},
  renderOpts: SerializerRendererOpts = {},
  path: string = '',
): { data: unknown; unrendered: UnrenderedResponseValue | null } {
  // each plain object and array is walked once: a value reached again,
  // through a shared reference or a cycle, gets the result of the first
  // walk (the original, if that walk has not finished, i.e. in a cycle,
  // which JSON-encoding refuses anyway)
  const walked = new Map<object, unknown>()
  // each object inside a class instance is searched once, for the same reason
  const searched = new Set<object>()
  let unrendered: UnrenderedResponseValue | null = null

  function isUnrendered(value: object, valuePath: string, isPlain: boolean) {
    if (value instanceof Dream || (!isPlain && (value as { serializers?: unknown }).serializers)) {
      unrendered = { path: valuePath, value }
      return true
    }
    return false
  }

  function walk(value: unknown, valuePath: string): unknown {
    if (unrendered || value === null || typeof value !== 'object') return value

    if (dataIsSerializerBuilder(value)) return walk(value.render(passthrough, renderOpts), valuePath)

    const isArray = Array.isArray(value)
    const isPlain = isArray || isPlainObject(value)

    if (isUnrendered(value, valuePath, isPlain)) return value

    if (!isPlain) {
      search(value, valuePath)
      return value
    }
    if (walked.has(value)) return walked.get(value)
    walked.set(value, value)

    let copy: unknown[] | Record<string, unknown> | null

    if (isArray) {
      const array = value as unknown[]
      let arrayCopy: unknown[] | null = null
      array.forEach((element, index) => {
        const result = walk(element, `${valuePath}[${index}]`)
        if (result !== element) {
          arrayCopy ??= [...array]
          arrayCopy[index] = result
        }
      })
      copy = arrayCopy
    } else {
      const record = value as Record<string, unknown>
      let recordCopy: Record<string, unknown> | null = null
      for (const key of Object.keys(record)) {
        const result = walk(record[key], joinPath(valuePath, key))
        if (result !== record[key]) {
          recordCopy ??= { ...record }
          recordCopy[key] = result
        }
      }
      copy = recordCopy
    }

    const result = copy ?? value
    walked.set(value, result)
    return result
  }

  // searches what JSON-encoding sends of a value inside a class instance
  // (an array's elements, any other object's own enumerable keys, nothing of
  // a value with a toJSON function) for a model or view model, changing
  // nothing: a builder here is not rendered, and is searched as it is sent
  function search(value: unknown, valuePath: string) {
    if (unrendered || value === null || typeof value !== 'object') return

    const isArray = Array.isArray(value)
    if (isUnrendered(value, valuePath, isArray || isPlainObject(value))) return
    if (typeof (value as { toJSON?: unknown }).toJSON === 'function') return
    if (searched.has(value)) return
    searched.add(value)

    if (isArray) {
      const array = value as unknown[]
      array.forEach((element, index) => search(element, `${valuePath}[${index}]`))
    } else {
      const record = value as Record<string, unknown>
      for (const key of Object.keys(record)) search(record[key], joinPath(valuePath, key))
    }
  }

  const rendered = walk(data, path)
  return { data: rendered, unrendered }
}

export function dataIsSerializerBuilder(
  data: unknown,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): data is DreamSerializerBuilder<any, any, any> | ObjectSerializerBuilder<any, any> {
  return data instanceof DreamSerializerBuilder || data instanceof ObjectSerializerBuilder
}

function isPlainObject(value: object) {
  const prototype = Object.getPrototypeOf(value) as unknown
  return prototype === Object.prototype || prototype === null
}

function joinPath(path: string, key: string) {
  if (!/^[A-Za-z_$][\w$]*$/.test(key)) return `${path}[${JSON.stringify(key)}]`
  return path ? `${path}.${key}` : key
}
