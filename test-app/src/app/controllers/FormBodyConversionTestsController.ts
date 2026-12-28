import { OpenapiSchemaBodyShorthand } from '@rvoh/dream/openapi'
import { OpenapiSchemaRequestPropertiesShorthandWithFor } from '../../../../src/openapi-renderer/endpoint.js'
import { OpenAPI } from '../../../../src/package-exports/index.js'
import Pet from '../models/Pet.js'
import ApplicationController from './ApplicationController.js'

const FORM = 'application/x-www-form-urlencoded'

// refuses these in time exponential in the text's length; maxLength is the guard
const backtrackingPattern: OpenapiSchemaBodyShorthand = {
  type: 'string',
  maxLength: 16,
  pattern: '^(\\w+\\s?)*$',
}

// two variants that a field tells apart, and that declare other fields differently
const numbered: OpenapiSchemaBodyShorthand = {
  type: 'object',
  required: ['kind'],
  properties: {
    kind: { type: 'string', enum: ['numbered'] },
    code: 'integer',
    value: 'string',
    count: 'integer',
  },
}
const lettered: OpenapiSchemaBodyShorthand = {
  type: 'object',
  required: ['kind'],
  properties: {
    code: 'string',
    kind: { type: 'string', enum: ['lettered'] },
    value: 'string[]',
    count: 'integer',
    slug: backtrackingPattern,
  },
}

const properties: OpenapiSchemaRequestPropertiesShorthandWithFor = {
  count: 'integer',
  price: 'number',
  nullableCount: ['integer', 'null'],
  ids: 'integer[]',

  textOrInteger: { anyOf: [{ type: 'string' }, { type: 'integer' }] },
  integerOrText: { oneOf: [{ type: 'integer' }, { type: 'string' }] },
  booleanOrText: { anyOf: [{ type: 'boolean' }, { type: 'string' }] },
  integerOrAuto: { oneOf: [{ type: 'integer' }, { type: 'string', enum: ['auto'] }] },
  tagsOrNull: { anyOf: [{ type: 'array', items: { type: 'string' } }, { type: 'null' }] },
  nullableObject: {
    anyOf: [{ type: 'object', properties: { count: 'integer', price: 'number' } }, { type: 'null' }],
  },
  oneOfNumberedFirst: { oneOf: [numbered, lettered] },
  oneOfLetteredFirst: { oneOf: [lettered, numbered] },
  anyOfNumberedFirst: { anyOf: [numbered, lettered] },
  anyOfLetteredFirst: { anyOf: [lettered, numbered] },
  overlapping: {
    anyOf: [
      { type: 'object', properties: { note: 'string' } },
      { type: 'object', properties: { count: 'integer' } },
      { type: 'object', properties: { active: 'boolean' } },
    ],
  },
  union: {
    oneOf: [{ type: 'null' }, { type: 'object', properties: { inner: { oneOf: [numbered, lettered] } } }],
  },

  nullableText: ['string', 'null'],
  nullableTextWithMinLength: { type: ['string', 'null'], minLength: 1 },
  nullableEnum: { type: ['string', 'null'], enum: ['a', 'b', null] },
  nullableEnumWithBlank: { type: ['string', 'null'], enum: ['', 'a', null] },
  nullableDate: ['date', 'null'],
  nullableDateTime: ['date-time', 'null'],
  nullableBigint: ['bigint', 'null'],
  nullableDecimal: ['decimal', 'null'],
  date: 'date',

  slug: backtrackingPattern,
}

const fields = { contentType: FORM, type: 'object', properties } as const
const variants = { oneOf: [numbered, lettered] }

/**
 * Endpoints that take a form whose fields are hard to read from text: unions,
 * blank values, and text that only looks like a number. Each answers with the
 * params it was given.
 */
export default class FormBodyConversionTestsController extends ApplicationController {
  @OpenAPI({ status: 200, requestBody: fields })
  public fields() {
    this.echo()
  }

  @OpenAPI({ status: 200, validate: { all: false }, requestBody: fields })
  public fieldsWithoutValidation() {
    this.echo()
  }

  @OpenAPI({ status: 200, requestBody: { contentType: [FORM, 'application/json'], ...variants } })
  public variants() {
    this.echo()
  }

  @OpenAPI({
    status: 200,
    validate: { all: false },
    requestBody: { contentType: [FORM, 'application/json'], ...variants },
  })
  public variantsWithoutValidation() {
    this.echo()
  }

  @OpenAPI(Pet, {
    status: 200,
    responses: { 200: { type: 'object' } },
    requestBody: { contentType: FORM, params: ['name', 'species', 'lastSeenAt', 'collarCount'] },
  })
  public modelForm() {
    this.echo()
  }

  private echo() {
    this.ok({ params: this.params })
  }
}
