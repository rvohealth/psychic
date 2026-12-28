import { OpenapiSchemaRequestPropertiesShorthandWithFor } from '../../../../src/openapi-renderer/endpoint.js'
import { OpenAPI } from '../../../../src/package-exports/index.js'
import Pet from '../models/Pet.js'
import { ArrayFieldSerializer } from '../serializers/FormBodyTestSerializer.js'
import ApplicationController from './ApplicationController.js'

const properties: OpenapiSchemaRequestPropertiesShorthandWithFor = {
  count: 'integer',
  price: 'number',
  active: 'boolean',
  size: { type: 'string', enum: ['1', '2'] },
  note: 'string',
  nullableCount: ['integer', 'null'],
  code: { anyOf: [{ type: 'integer', maximum: 5 }, { type: 'string' }] },
  limit: { anyOf: [{ type: 'integer' }, { type: 'null' }] },
  optIn: { anyOf: [{ type: 'boolean' }, { type: 'null' }] },
  amenities: 'string[]',
  ids: 'integer[]',
  nested: { type: 'object', properties: { count: 'integer' } },
  items: { type: 'array', items: { type: 'object', properties: { quantity: 'integer' } } },
}

/**
 * Endpoints that declare what content types their request body takes. Each
 * answers with the params it was given, and the body as it was sent.
 */
export default class FormBodyTestsController extends ApplicationController {
  @OpenAPI({
    status: 200,
    requestBody: {
      contentType: 'application/x-www-form-urlencoded',
      type: 'object',
      required: ['count'],
      properties,
    },
  })
  public form() {
    this.echo()
  }

  @OpenAPI({
    status: 200,
    validate: { all: false, ajvOptions: { removeAdditional: 'all' } },
    requestBody: {
      contentType: 'application/x-www-form-urlencoded',
      type: 'object',
      required: ['count'],
      properties,
    },
  })
  public formWithoutValidation() {
    this.echo()
  }

  @OpenAPI({
    status: 200,
    requestBody: {
      contentType: ['application/json', 'application/x-www-form-urlencoded'],
      type: 'object',
      properties,
    },
  })
  public formOrJson() {
    this.echo()
  }

  @OpenAPI({
    status: 200,
    requestBody: { contentType: 'application/json', type: 'object', properties },
  })
  public jsonOnly() {
    this.echo()
  }

  @OpenAPI(Pet, {
    status: 200,
    responses: { 200: { type: 'object' } },
    requestBody: {
      contentType: 'application/x-www-form-urlencoded',
      params: ['name', 'collarCountInt', 'likesWalks', 'favoriteTreats'],
    },
  })
  public modelForm() {
    this.ok({
      params: this.paramsFor(Pet, { only: ['name', 'collarCountInt', 'likesWalks', 'favoriteTreats'] }),
    })
  }

  @OpenAPI({
    status: 200,
    requestBody: {
      contentType: 'application/x-www-form-urlencoded',
      $serializer: ArrayFieldSerializer,
    },
  })
  public serializerForm() {
    this.echo()
  }

  // says that it takes a form, and nothing about its fields
  @OpenAPI({ status: 200, requestBody: { contentType: 'application/x-www-form-urlencoded' } })
  public undescribedForm() {
    this.echo()
  }

  private echo() {
    this.ok({ params: this.params, rawBody: this.ctx.request.rawBody })
  }
}
