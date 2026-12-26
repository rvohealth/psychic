import { ValidateFunction } from 'ajv'
import InvalidFormRequestBody from '../../error/openapi/InvalidFormRequestBody.js'
import OpenapiRequestValidationFailure from '../../error/openapi/OpenapiRequestValidationFailure.js'
import OpenapiResponseValidationFailure from '../../error/openapi/OpenapResponseValidationFailure.js'
import {
  createValidator,
  formatAjvErrors,
  ValidateOpenapiSchemaOptions,
} from '../../helpers/validateOpenApiSchema.js'
import PsychicApp from '../../psychic-app/index.js'
import { OpenapiValidateTarget } from '../defaults.js'
import { SerializerArray } from '../body-segment.js'
import OpenapiEndpointRenderer, {
  OpenapiContent,
  OpenapiParameterResponse,
  OpenapiRenderOpts,
  requestBodySchema,
  serializersToSchemaObjects,
} from '../endpoint.js'
import formBodyConverter, { FormBodyConverter } from './formBodyConverter.js'
import isOpenapiArraySchema from './isOpenapiArraySchema.js'
import legacyImplicitRequestBodyParamsConfig from './legacyImplicitRequestBodyParamsConfig.js'
import schemaRejectsEmptyObject from './schemaRejectsEmptyObject.js'
import suppressResponseEnumsConfig from './suppressResponseEnumsConfig.js'
import { cacheValidator, getCachedValidator } from './validator-cache.js'

// each endpoint's compiled form converters, by openapiName
const formBodyConverters = new WeakMap<object, Record<string, FormBodyConverter | undefined>>()

/**
 * @internal
 *
 * Used to validate specific parts of a request, such
 * as the body or headers, as well as the response body.
 */
export default class OpenapiPayloadValidator {
  constructor(
    /**
     * the openapiName to validate against
     */
    private openapiName: string,

    /**
     * the OpenapiEndpointRenderer attached to the controller
     * for this particular action
     */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private openapiEndpointRenderer: OpenapiEndpointRenderer<any, any>,
  ) {}

  /**
   * @internal
   *
   * validates the provided request body against the request body
   * shape specified by the openapi decorator. Will bypass validation
   * unless validation is explicitly activated for requestBody at
   * either the OpenAPI decorator level, or else the openapi config
   * for the provided openapiName.
   *
   * @param body - the request body
   */
  public validateOpenapiRequestBody(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body: any,
  ): void {
    const openapiEndpointRenderer = this.openapiEndpointRenderer
    const openapiName = this.openapiName
    const routes = PsychicApp.getOrFail().routesCache

    if (openapiEndpointRenderer.shouldValidateRequestBody(openapiName)) {
      const schema = requestBodySchema(
        openapiEndpointRenderer['computedRequestBody'](routes, {
          openapiName,
          renderOpts: this.renderOpts,
        }).openapi,
      )

      if (schema) {
        this.validateOrFail(body, schema, 'requestBody')
      }
    }
  }

  /**
   * @internal
   *
   * Converts the values of a form, which are all text, to the types the
   * endpoint's request body declares, whether or not the endpoint
   * validates its request body. Nothing is refused here (see
   * formBodyConverter); an endpoint that validates then checks the
   * converted body with validateOpenapiRequestBody, as it checks JSON.
   *
   * Call it only for a form, sent to an endpoint that declares one.
   *
   * @param body - the parsed form
   * @returns the form converted, the one given left as it was
   */
  public convertFormBody(body: object): object {
    return this.formBodyConverterOrFail()(body)
  }

  /**
   * @internal
   *
   * What convertFormBody converts with, compiled once. PsychicApp.init calls
   * this for every routed action that takes a form, so that a request body
   * that does not compile stops the boot, and not the first form.
   */
  public formBodyConverterOrFail(): FormBodyConverter {
    const converters = formBodyConverters.get(this.openapiEndpointRenderer) ?? {}
    formBodyConverters.set(this.openapiEndpointRenderer, converters)

    try {
      return (converters[this.openapiName] ??= this.buildFormBodyConverter())
    } catch (cause) {
      throw new InvalidFormRequestBody(
        this.openapiEndpointRenderer['controllerClass'],
        this.openapiEndpointRenderer['action'],
        this.openapiName,
        cause,
      )
    }
  }

  /**
   * @internal
   *
   * The validators whose convertFormBody a form sent to this endpoint goes
   * through, none when it does not take one. A body is rendered with a
   * document's settings; a controller in none that the app configures uses
   * those of `default`, which always exists.
   *
   * @param openapiEndpointRenderer - the endpoint
   * @param openapiNames - the openapiNames of its controller
   */
  public static forForm(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    openapiEndpointRenderer: OpenapiEndpointRenderer<any, any>,
    openapiNames: readonly string[],
  ): OpenapiPayloadValidator[] {
    if (!openapiEndpointRenderer.requestBodyContentTypes.includes('application/x-www-form-urlencoded'))
      return []

    const { openapi } = PsychicApp.getOrFail()
    const configuredNames = openapiNames.filter(openapiName => openapi[openapiName])
    return (configuredNames.length ? configuredNames : ['default']).map(
      openapiName => new OpenapiPayloadValidator(openapiName, openapiEndpointRenderer),
    )
  }

  private buildFormBodyConverter(): FormBodyConverter {
    const { openapi, referencedSerializers } = this.openapiEndpointRenderer['requestBodyShape']({
      openapiName: this.openapiName,
      renderOpts: this.renderOpts,
    })

    return formBodyConverter({
      schema: requestBodySchema(openapi) ?? {},
      components: this.formBodyComponents(referencedSerializers),
      ajvOptions: this.getAjvOptions('requestBody'),
      wrapBareValue: (value, schema) => {
        const form = { value }
        this.conformQueryArrayParamsToOpenapiShape(form, [
          { name: 'value', schema: schema as OpenapiParameterResponse['schema'] },
        ])
        return form.value
      },
    })
  }

  /**
   * The components of the OpenAPI document, and those of the serializers the
   * request body itself references: those are missing from the document when
   * the endpoint is not in it, and its form is converted all the same.
   */
  private formBodyComponents(referencedSerializers: SerializerArray): object {
    const documentComponents = PsychicApp.getOrFail().getOpenapiFileOrFail(this.openapiName)?.components

    const schemas = {}
    serializersToSchemaObjects(
      this.openapiEndpointRenderer['controllerClass'],
      this.openapiEndpointRenderer['action'],
      referencedSerializers,
      {
        openapiName: this.openapiName,
        renderOpts: this.renderOpts,
        alreadyExtractedDescendantSerializers: {},
        renderedSchemasOpenapi: schemas,
      },
    )

    return { ...documentComponents, schemas: { ...schemas, ...documentComponents?.schemas } }
  }

  /**
   * @internal
   *
   * Whether request body validation for this endpoint rejects a
   * request sent without a body, which it reads as `{}`. The
   * schema is compiled under the same AJV options
   * validateOpenapiRequestBody uses for this endpoint.
   *
   * Used while the OpenAPI document is being rendered, so the
   * schema's `$ref`s resolve against the `components` passed in
   * rather than the openapi file on disk.
   *
   * @param requestBodySchema - the request body schema, as rendered into the OpenAPI document
   * @param components - the document's `components`
   */
  public requestBodyRejectsEmptyObject(requestBodySchema: unknown, components: object): boolean {
    return schemaRejectsEmptyObject(requestBodySchema, components, this.getAjvOptions('requestBody'))
  }

  /**
   * @internal
   *
   * validates the provided request headers against the header
   * shape specified by the openapi decorator. Will bypass validation
   * unless validation is explicitly activated for headers at
   * either the OpenAPI decorator level, or else the openapi config
   * for the provided openapiName.
   *
   * @param headers - the request headers
   */
  public validateOpenapiHeaders(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    headers: any,
  ): void {
    const openapiEndpointRenderer = this.openapiEndpointRenderer
    const openapiName = this.openapiName

    if (openapiEndpointRenderer.shouldValidateHeaders(openapiName)) {
      const headerSchemas = openapiEndpointRenderer['headersArray']({
        openapiName,
      })

      const camelizedHeaders = this.camelizedOpenapiHeaders(headers, headerSchemas)
      this.validateOrFail(
        camelizedHeaders,
        this.openapiParameterResponsesToSchemaObject(headerSchemas),
        'headers',
      )
    }
  }

  /**
   * @internal
   *
   * validates the provided request headers against the header
   * shape specified by the openapi decorator. Will bypass validation
   * unless validation is explicitly activated for headers at
   * either the OpenAPI decorator level, or else the openapi config
   * for the provided openapiName.
   *
   * @param query - the request query params
   */
  public validateOpenapiQuery<T>(query: T): void {
    const openapiEndpointRenderer = this.openapiEndpointRenderer
    const openapiName = this.openapiName

    if (openapiEndpointRenderer.shouldValidateQuery(openapiName)) {
      const openapiQueryParams = openapiEndpointRenderer['queryArray']({
        openapiName,
        renderOpts: this.renderOpts,
      })

      this.conformQueryArrayParamsToOpenapiShape(query, openapiQueryParams)

      this.validateOrFail(query, this.openapiParameterResponsesToSchemaObject(openapiQueryParams), 'query')
    }
  }

  /**
   * transforms the provided query when it detects an openapi
   * schema that desires an array, but is receiving
   * only a single query parameter. i.e. calling the following:
   *
   * ```ts
   * conformQueryArrayParamsToOpenapiShape(
   *   { int: 123, arr: 456 },
   *   {
   *     type: 'object',
   *     properties: {
   *       int: { type: 'integer' },
   *       arr: { type: 'array', items: { type: 'string' }}
   *     }
   *   }
   * )
   * // { int: 123, arr: ['456'] }
   * ```
   *
   * A form sent to an endpoint that declares one is conformed by it too
   * (see convertFormBody), since it is as ambiguous as a query string. A
   * JSON body never is.
   *
   * @param query - the provided query payload
   * @param queryOpenapiParameterResponses - the computed openapi parameter responses for this endpoint
   * @returns void
   */
  private conformQueryArrayParamsToOpenapiShape<T>(
    query: T,
    queryOpenapiParameterResponses: Pick<OpenapiParameterResponse, 'name' | 'schema'>[],
  ): void {
    queryOpenapiParameterResponses.forEach(parameterResponse => {
      if (isOpenapiArraySchema(parameterResponse.schema)) {
        const val = query[parameterResponse.name as keyof typeof query]

        if (val === '') {
          query[parameterResponse.name as keyof typeof query] = [] as T[keyof T]
        } else if (val !== undefined && !Array.isArray(val)) {
          query[parameterResponse.name as keyof typeof query] = [val] as T[keyof T]
        }
      }
    })
  }

  /**
   * @internal
   *
   * validates the rendered response body against the response
   * shape specified by the openapi decorator. Will bypass validation
   * unless validation is explicitly activated for responseBody at
   * either the OpenAPI decorator level, or else the openapi config
   * for the provided openapiName.
   *
   * @param data - the response body
   * @param statusCode - the status code used to render
   */
  public validateOpenapiResponseBody(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    data: any,
    statusCode: number,
  ): void {
    const openapiEndpointRenderer = this.openapiEndpointRenderer
    const openapiName = this.openapiName

    if (openapiEndpointRenderer.shouldValidateResponseBody(openapiName)) {
      const schema = this.getResponseSchema(statusCode)

      if (schema) {
        this.validateOrFail(data, schema, 'responseBody')
      }
    }
  }

  /**
   * @internal
   *
   * Retrieves the OpenAPI response schema for a given status code.
   * Returns undefined if no schema is defined for this endpoint/status code.
   *
   * @param statusCode - the HTTP status code
   * @returns The response schema, or undefined if not found
   */
  public getResponseSchema(statusCode: number): object | undefined {
    const openapiEndpointRenderer = this.openapiEndpointRenderer
    const openapiName = this.openapiName

    const openapiResponseBody = openapiEndpointRenderer['parseResponses']({
      openapiName,
      renderOpts: this.renderOpts,
    }).openapi?.[statusCode.toString() as '200'] as OpenapiContent

    return openapiResponseBody?.['content']?.['application/json']?.['schema']
  }

  /**
   * @internal
   *
   * Retrieves the OpenAPI response schema for a given status code with
   * all components merged in. This is the schema format needed by
   * fast-json-stringify and AJV validators.
   *
   * @param statusCode - the HTTP status code
   * @returns The response schema with components, or undefined if not found
   */
  public getResponseSchemaWithComponents(statusCode: number): object | undefined {
    const schema = this.getResponseSchema(statusCode)
    if (!schema) return undefined

    return this.addComponentsToSchema(schema)
  }

  /**
   * @internal
   *
   * return renderOpts that would be used for this endpoint
   */
  private get renderOpts(): OpenapiRenderOpts {
    return {
      casing: 'camel',
      suppressResponseEnums: suppressResponseEnumsConfig(this.openapiName),
      legacyImplicitRequestBodyParams: legacyImplicitRequestBodyParamsConfig(this.openapiName),
    }
  }

  /**
   * @internal
   *
   * transforms the headerSchemas array provided into an object that can
   * be used to validate against the headers provided in the request
   *
   * @param openapiParams - the array of headers computed by the openapi endpoint renderer
   * @returns the same headers object, but any headers matching those in the openapi schema are camelized
   */
  private openapiParameterResponsesToSchemaObject(
    /**
     * either the headers or query parameters of a request
     */
    openapiParams: OpenapiParameterResponse[],
  ) {
    const properties = openapiParams.reduce(
      (agg, headerSchema) => {
        agg[headerSchema.name] = headerSchema.schema
        return agg
      },
      {} as Record<string, unknown>,
    )

    return {
      type: 'object',
      required: openapiParams.filter(schema => schema.required).map(schema => schema.name),
      properties,
    }
  }

  /**
   * @internal
   *
   * identifies lowercased headers provided by express that match those
   * provided in the headerSchemas, and transforms the found keys to match
   * those in the headerSchemas.
   *
   * @param headers - the headers provided by the request
   * @param headerSchemas - the array of headers computed by the openapi endpoint renderer
   * @returns the same headers object, but any headers matching those in the openapi schema are camelized
   */
  private camelizedOpenapiHeaders(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    headers: any,
    headerSchemas: OpenapiParameterResponse[],
  ) {
    const headerSchemaMap = headerSchemas.reduce(
      (agg, schema) => {
        agg[schema.name.toLowerCase()] = schema
        return agg
      },
      {} as Record<string, OpenapiParameterResponse>,
    )

    const camelizedHeaders = Object.keys((headers || {}) as object).reduce(
      (agg, headerKey) => {
        const matchingKey = headerSchemaMap[headerKey]?.name || headerKey

        // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
        agg[matchingKey] = headers[headerKey]

        return agg
      },
      {} as Record<string, unknown>,
    )

    return camelizedHeaders
  }

  /**
   * @internal
   *
   * validates a provided data against the provided openapiSchema.
   * If validation fails, an OpenapiRequestValidationFailure (which
   * psychic answers with a 400) or, for the response body, an
   * OpenapiResponseValidationFailure (a 500) is raised. Either way,
   * the response body is empty: the errors are never sent.
   *
   * @param data - the data to validate
   */
  private validateOrFail(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    data: any,
    openapiSchema: object,
    target: OpenapiValidateTarget,
  ) {
    const cacheKey = this.getCacheKey(target)
    const schemaWithComponents = this.addComponentsToSchema(openapiSchema)
    const ajvOptions = this.getAjvOptions(target)

    const validator =
      getCachedValidator(cacheKey) ||
      this.compileAndCacheValidator(cacheKey, schemaWithComponents, ajvOptions)

    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    const clonedData = structuredClone(data || {})
    const isValid = validator(clonedData)

    if (!isValid) {
      const errorClass =
        target === 'responseBody' ? OpenapiResponseValidationFailure : OpenapiRequestValidationFailure
      throw new errorClass(formatAjvErrors(validator.errors || []), target, {
        controllerClass: this.openapiEndpointRenderer['controllerClass'],
        action: this.openapiEndpointRenderer['action'],
        openapiName: this.openapiName,
      })
    }
  }

  /**
   * @internal
   *
   * Generates a cache key for the validator based on controller, action, openapiName, and target.
   *
   * @param target - the validation target (one of: 'requestBody', 'query', 'headers', 'responseBody')
   * @returns cache key string
   */
  private getCacheKey(target: OpenapiValidateTarget): string {
    const controllerClass = this.openapiEndpointRenderer['controllerClass']
    const actionName = this.openapiEndpointRenderer['action']
    return `${controllerClass.globalName}#${actionName}|${this.openapiName}|${target}`
  }

  /**
   * @internal
   *
   * Compiles a validator using AJV and caches it for future use.
   *
   * @param cacheKey - the cache key for this validator
   * @param schema - the schema to compile
   * @param options - AJV options
   * @returns compiled validator function
   */
  private compileAndCacheValidator(
    cacheKey: string,
    schema: object,
    options: ValidateOpenapiSchemaOptions,
  ): ValidateFunction {
    const validator = createValidator(schema, options)
    cacheValidator(cacheKey, validator)
    return validator
  }

  /**
   * @internal
   *
   * Takes a schema and adds all of the missing components
   * that may or may not be needed to evaluate the schema provided.
   * This intervention is necessary, since controller openapi
   * specs can reference schema components that aren't defined
   * within the openapi decorators used in that controller.
   *
   * @param schema - the schema you want components to be added to
   * @returns an object which contains the original schema, as well as the merged components found in the corresponding openapi file
   */
  private addComponentsToSchema<T>(schema: T): T {
    const correspondingOpenapiFileData = PsychicApp.getOrFail().getOpenapiFileOrFail(this.openapiName)

    return {
      ...schema,
      components: correspondingOpenapiFileData?.components,
    }
  }

  /**
   * @internal
   *
   * Builds the AJV options for the provided target from the
   * openapi config for this openapiName and the endpoint's own
   * `validate.ajvOptions`, which take precedence.
   */
  private getAjvOptions(target: OpenapiValidateTarget): ValidateOpenapiSchemaOptions {
    const rendererOpts = this.openapiEndpointRenderer['validate']?.['ajvOptions']
    const openapiConf = PsychicApp.getOrFail().openapi?.[this.openapiName]

    return {
      ...openapiConf?.validate?.ajvOptions,
      ...rendererOpts,

      // if headers or query, we want to levarage ajv type coercion,
      // so that a query or header parameter can have a type of i.e. number
      // or boolean without failing to coerce, since by default our
      // ajv instance will be instantiated with coerceTypes=false.
      // A request body is never coerced here: JSON says which type each
      // value is, and a form is converted before it is validated (see
      // convertFormBody), so an endpoint that takes both holds the two to
      // the same schema with the same cached validator
      coerceTypes: target === 'headers' || target === 'query',
    }
  }
}
