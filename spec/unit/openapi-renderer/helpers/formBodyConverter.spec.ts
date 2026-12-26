import formBodyConverter from '../../../../src/openapi-renderer/helpers/formBodyConverter.js'

// What a form sent to an endpoint becomes is in spec/unit/server/form-body.spec.ts
// and form-body-conversion.spec.ts. These are for what a request cannot show.
describe('formBodyConverter', () => {
  const converterFor = (schema: object, components: object = {}, ajvOptions: object = {}) =>
    formBodyConverter({ schema, components, ajvOptions, wrapBareValue: value => value })

  // Without what the converter remembers of each object, this takes minutes:
  // the work is multiplied by the number of branches at each level
  it('reads a union nested in each branch of itself in a time that does not multiply with each level', () => {
    const Node = {
      anyOf: Array.from({ length: 8 }, (_, i) => ({
        type: 'object',
        required: ['kind'],
        properties: {
          kind: { type: 'string', enum: [`kind${i}`] },
          count: { type: 'integer' },
          child: { $ref: '#/components/schemas/Node' },
        },
      })),
    }
    const nested = (depth: number, kind: string, count: unknown): object => ({
      kind,
      count,
      ...(depth ? { child: nested(depth - 1, kind, count) } : {}),
    })
    const convert = converterFor({ $ref: '#/components/schemas/Node' }, { schemas: { Node } })

    const start = performance.now()
    expect(convert(nested(5, 'kind7', '5'))).toEqual(nested(5, 'kind7', 5))
    expect(convert(nested(5, 'none', '5'))).toEqual(nested(5, 'none', 5))
    expect(performance.now() - start).toBeLessThan(1000)
  })

  it('reads a branch that leaves its type to the schema around it', () => {
    const convert = converterFor({
      type: 'object',
      anyOf: [{ required: ['count'], properties: { count: { type: 'integer' } } }, { required: ['note'] }],
    })
    expect(convert({ count: '5' })).toEqual({ count: 5 })
  })

  it('keeps fields that the ajvOptions have request validation remove', () => {
    const convert = converterFor(
      { anyOf: [{ type: 'object', properties: { count: { type: 'integer' } } }] },
      {},
      { removeAdditional: 'all' },
    )
    expect(convert({ count: '5', other: 'a' })).toEqual({ count: 5, other: 'a' })
  })

  it('leaves the form it is given as it was', () => {
    const form = { count: '5', nested: { count: '6' } }
    const count = { type: 'integer' }
    const convert = converterFor({
      type: 'object',
      properties: { count, nested: { type: 'object', properties: { count } } },
    })
    expect(convert(form)).toEqual({ count: 5, nested: { count: 6 } })
    expect(form).toEqual({ count: '5', nested: { count: '6' } })
  })
})
