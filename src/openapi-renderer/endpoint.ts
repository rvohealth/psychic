import { Dream, DreamApp } from '@rvoh/dream'
import {
  OpenapiAllTypes,
  OpenapiFormats,
  OpenapiSchemaArray,
  OpenapiSchemaBody,
  OpenapiSchemaBodyShorthand,
  OpenapiSchemaExpressionAllOf,
  OpenapiSchemaExpressionAnyOf,
  OpenapiSchemaExpressionOneOf,
  OpenapiSchemaExpressionRef,
  OpenapiSchemaObject,
  OpenapiSchemaProperties,
  OpenapiSchemaPropertiesShorthand,
  OpenapiShorthandPrimitiveTypes,
} from '@rvoh/dream/openapi'
import {
  DreamAttributes,
  DreamModelSerializerType,
  DreamOrViewModelClassSerializerKey,
  DreamParamSafeAttributes,
  DreamSerializable,
  DreamSerializableArray,
  SerializerCasing,
  SimpleObjectSerializerType,
  UpdateableProperties,
  ViewModelClass,
} from '@rvoh/dream/types'
import { cloneDeepSafe, compact, intersection, sortBy } from '@rvoh/dream/utils'
import PsychicController from '../controller/index.js'
import { HttpStatusCode, HttpStatusCodeNumber } from '../error/http/status-codes.js'
import OpenApiFailedToLookupSerializerForEndpoint from '../error/openapi/FailedToLookupSerializerForEndpoint.js'
import InvalidRequestBodyContentType from '../error/openapi/InvalidRequestBodyContentType.js'
import NonSerializerDerivedInOpenapiEndpointRenderer from '../error/openapi/NonSerializerDerivedInOpenapiEndpointRenderer.js'
import NonSerializerDerivedInToSchemaObjects from '../error/openapi/NonSerializerDerivedInToSchemaObjects.js'
import OpenApiSerializerForEndpointNotAFunction from '../error/openapi/SerializerForEndpointNotAFunction.js'
import isObject from '../helpers/isObject.js'
import { DreamOrViewModelClassSerializerArrayKeys } from '../helpers/typeHelpers.js'
import { ValidateOpenapiSchemaOptions } from '../helpers/validateOpenApiSchema.js'
import PsychicApp from '../psychic-app/index.js'
import { ControllerActionRouteConfig, RouteConfig } from '../router/route-manager.js'
import { HttpMethod } from '../router/types.js'
import OpenapiSegmentExpander, {
  OpenapiBodySegment,
  OpenapiBodySegmentRendererOpts,
  ReferencedSerializersAndOpenapiEndpointResponse,
  ReferencedSerializersAndOpenapiResponses,
  SerializerArray,
} from './body-segment.js'
import { DEFAULT_OPENAPI_RESPONSES, OpenapiValidateTarget } from './defaults.js'
import buildDreamRequestBodyShape from './helpers/buildDreamRequestBodyShape.js'
import OpenapiEnumCollector from './helpers/OpenapiEnumCollector.js'
import openapiOpts from './helpers/openapiOpts.js'
import openapiRoute from './helpers/openapiRoute.js'
import safelyAttachCursorPaginationParamToRequestBodySegment from './helpers/safelyAttachCursorPaginationParamToRequestBodySegment.js'
import safelyAttachPaginationParamToRequestBodySegment from './helpers/safelyAttachPaginationParamsToBodySegment.js'
import SerializerOpenapiRenderer from './SerializerOpenapiRenderer.js'

export interface OpenapiRenderOpts {
  casing: SerializerCasing
  suppressResponseEnums: boolean
  legacyImplicitRequestBodyParams: boolean
  /**
   * When present, every enum-backed Dream column rendered into the document
   * reports its spec-visible values to this collector (used by
   * `PsychicBin.syncClientEnums` to derive client enums from the OpenAPI
   * surface without a database connection).
   */
  enumCollector?: OpenapiEnumCollector | undefined
}

export interface ToPathObjectOpts {
  openapiName: string
  renderOpts: OpenapiRenderOpts
}
export interface ToSchemaObjectOpts {
  openapiName: string
  renderOpts: OpenapiRenderOpts

  alreadyExtractedDescendantSerializers: Record<string, boolean>
  renderedSchemasOpenapi: Record<string, OpenapiSchemaBody>

  serializersAppearingInHandWrittenOpenapi: SerializerArray
}

export default class OpenapiEndpointRenderer<
  DreamsOrSerializersOrViewModels extends DreamSerializable | DreamSerializableArray,
  const ForOption extends typeof Dream,
> {
  private many: OpenapiEndpointRendererOpts['many']
  private paginate: OpenapiEndpointRendererOpts['paginate']
  private cursorPaginate: OpenapiEndpointRendererOpts['cursorPaginate']
  private scrollPaginate: OpenapiEndpointRendererOpts['scrollPaginate']
  private responses: OpenapiEndpointRendererOpts['responses']
  private serializerKey: OpenapiEndpointRendererOpts<
    DreamsOrSerializersOrViewModels,
    ForOption
  >['serializerKey']
  private pathParams: OpenapiEndpointRendererOpts['pathParams']
  private requestBody: OpenapiEndpointRendererOpts<DreamsOrSerializersOrViewModels, ForOption>['requestBody']
  private _requestBodyContentTypes: readonly OpenapiRequestBodyContentType[]
  private headers: OpenapiEndpointRendererOpts['headers']
  private query: OpenapiEndpointRendererOpts['query']
  private status: OpenapiEndpointRendererOpts['status']
  private tags: OpenapiEndpointRendererOpts['tags']
  private security: OpenapiEndpointRendererOpts['security']
  private summary: OpenapiEndpointRendererOpts['summary']
  private description: OpenapiEndpointRendererOpts['description']
  private omitDefaultHeaders: OpenapiEndpointRendererOpts['omitDefaultHeaders']
  private omitDefaultResponses: OpenapiEndpointRendererOpts['omitDefaultResponses']
  private defaultResponse: OpenapiEndpointRendererOpts['defaultResponse']
  private validate: OpenapiValidateOption | undefined = undefined
  private fastJsonStringify: boolean = false

  /**
   * instantiates a new OpenapiEndpointRenderer.
   * This class is used by the `@Openapi` decorator
   * to store information related to a controller's action
   * for use in other parts of the app.
   *
   * the current sole purpose of this renderer is to store
   * endpoint information to use when generating an openapi.json
   * file, which is done using the static:
   * ```ts
   * const openapiJsonContents = await OpenapiEndpointRenderer.buildOpenapiObject()
   * const json = JSON.encode(openapiJsonContents, null, 2)
   * ```
   */
  constructor(
    public dreamsOrSerializers: DreamsOrSerializersOrViewModels | null,
    private controllerClass: typeof PsychicController,
    private action: string,

    {
      requestBody,
      headers,
      many,
      paginate,
      cursorPaginate,
      scrollPaginate,
      query,
      responses,
      serializerKey,
      status,
      tags,
      security,
      pathParams,
      description,
      summary,
      omitDefaultHeaders,
      omitDefaultResponses,
      defaultResponse,
      validate,
      fastJsonStringify,
    }: OpenapiEndpointRendererOpts<DreamsOrSerializersOrViewModels, ForOption> = {},
  ) {
    const { contentTypes, shape } = splitRequestBodyContentType(requestBody)
    this._requestBodyContentTypes = contentTypes
    this.requestBody = shape
    this.headers = headers
    this.many = many
    this.paginate = paginate
    this.cursorPaginate = cursorPaginate
    this.scrollPaginate = scrollPaginate
    this.query = query
    this.responses = responses
    this.serializerKey = serializerKey
    this.status = status
    this.security = security
    this.pathParams = pathParams
    this.summary = summary
    this.description = description
    this.tags = tags === undefined ? controllerClass.openapiConfig?.tags || [] : tags
    this.omitDefaultHeaders =
      omitDefaultHeaders === undefined
        ? controllerClass.openapiConfig?.omitDefaultHeaders || false
        : omitDefaultHeaders
    this.omitDefaultResponses =
      omitDefaultResponses === undefined
        ? controllerClass.openapiConfig?.omitDefaultResponses || false
        : omitDefaultResponses
    this.defaultResponse = defaultResponse
    this.validate = validate
    this.fastJsonStringify = fastJsonStringify ?? false
  }

  /**
   * @internal
   *
   * reads the validation options for this particular endpoint. If they
   * explicitly permit or don't permit validation on requestBody, then it
   * will return true or false. If validation is not set on this endpoint,
   * it will fall back to PsychicApp to see if validation is turned on
   * globally for the request body for the given openapiName.
   */
  public shouldValidateRequestBody(openapiName: string) {
    return this.shouldValidateOpenapiPayload(openapiName, 'requestBody')
  }

  /**
   * @internal
   *
   * reads the validation options for this particular endpoint. If they
   * explicitly permit or don't permit validation on requestBody, then it
   * will return true or false. If validation is not set on this endpoint,
   * it will fall back to PsychicApp to see if validation is turned on
   * globally for the request body for the given openapiName.
   */
  public shouldValidateHeaders(openapiName: string) {
    return this.shouldValidateOpenapiPayload(openapiName, 'headers')
  }

  /**
   * @internal
   *
   * reads the validation options for this particular endpoint. If they
   * explicitly permit or don't permit validation on query, then it
   * will return true or false. If validation is not set on this endpoint,
   * it will fall back to PsychicApp to see if validation is turned on
   * globally for the query for the given openapiName.
   */
  public shouldValidateQuery(openapiName: string) {
    return this.shouldValidateOpenapiPayload(openapiName, 'query')
  }

  /**
   * @internal
   *
   * reads the validation options for this particular endpoint. If they
   * explicitly permit or don't permit validation on responseBody, then it
   * will return true or false. If validation is not set on this endpoint,
   * it will fall back to PsychicApp to see if validation is turned on
   * globally for the response body for the given openapiName.
   */
  public shouldValidateResponseBody(openapiName: string) {
    return this.shouldValidateOpenapiPayload(openapiName, 'responseBody')
  }

  /**
   * @internal
   *
   * reads the validation options for this particular endpoint. If they
   * explicitly permit or don't permit validation on the provided type, then it
   * will return true or false. If validation is not set on this endpoint,
   * it will fall back to PsychicApp to see if validation is turned on
   * globally for the provided type for the given openapiName.
   */
  private shouldValidateOpenapiPayload(openapiName: string, target: OpenapiValidateTarget): boolean {
    if (this.validate?.all !== undefined) return this.validate.all
    if (this.validate?.[target] !== undefined) return this.validate[target]
    return PsychicApp.getOrFail().openapiValidationIsActive(openapiName, target)
  }

  /**
   * @internal
   *
   * Each Endpoint renderer contains both path and schema data
   * for the respective endpoint. The OpenapiAppRenderer#toObject method
   * examines each controller, scanning for @OpenAPI decorator calls,
   * each of which instantiates a new OpenapiEndpointRenderer. The
   * OpenapiAppRenderer#toObject will call both `#toPathObject` AND
   * `#toSchemaObject`, combining them both into part of the final
   * Openapi output.
   *
   * `#toPathObject` specifically builds the `paths` portion of the
   * final openapi.json output
   */
  public toPathObject(
    routes: RouteConfig[],
    { openapiName, renderOpts }: ToPathObjectOpts,
  ): ReferencedSerializersAndOpenapiEndpointResponse {
    const path = this.computedPath(routes)
    const method = this.computedMethod(routes)
    const requestBodyAndReferencedSerializers = this.computedRequestBody(routes, { openapiName, renderOpts })
    const requestBody = requestBodyAndReferencedSerializers.openapi
    const responsesAndReferencedSerializers = this.parseResponses({ openapiName, renderOpts })

    const output = {
      [path]: {
        parameters: [
          ...this.headersArray({ openapiName }),
          ...this.pathParamsArray(routes),
          ...this.queryArray({ openapiName, renderOpts }),
        ],
        [method]: {
          tags: this.tags || [],
        },
      },
    } as unknown as OpenapiEndpointResponse

    const outputPath = output[path]
    if (outputPath === undefined) throw new Error(`no output for path ${path}`)

    if (this.summary) {
      outputPath[method].summary = this.summary
    }

    if (this.description) {
      outputPath[method].description = this.description
    }

    if (this.security) {
      outputPath[method].security = this.security
    }

    if (requestBody) {
      outputPath[method]['requestBody'] = requestBody
    }

    outputPath[method].responses = responsesAndReferencedSerializers.openapi

    return {
      referencedSerializers: [
        ...requestBodyAndReferencedSerializers.referencedSerializers,
        ...responsesAndReferencedSerializers.referencedSerializers,
      ],
      openapi: output,
    }
  }

  /**
   * @internal
   *
   * Each Endpoint renderer contains both path and schema data
   * for the respective endpoint. The OpenapiAppRenderer#toObject method
   * examines each controller, scanning for @OpenAPI decorator calls,
   * each of which instantiates a new OpenapiEndpointRenderer. The
   * OpenapiAppRenderer#toObject will call both `#toPathObject` AND
   * `#toSchemaObject`, combining them both into part of the final
   * Openapi output.
   *
   * `#toSchemaObject` specifically builds the `components.schema` portion of the
   * final openapi.json output, adding any relevant entries that were uncovered
   * while parsing the responses and provided callback function.
   */
  public toSchemaObject({
    openapiName,
    renderOpts,

    alreadyExtractedDescendantSerializers,
    renderedSchemasOpenapi,

    serializersAppearingInHandWrittenOpenapi,
  }: ToSchemaObjectOpts): void {
    const serializers =
      this.extractSerializerFromSerializableArgument() ??
      ([] as (DreamModelSerializerType | SimpleObjectSerializerType)[])

    serializersToSchemaObjects(
      this.controllerClass,
      this.action,
      [...serializers, ...serializersAppearingInHandWrittenOpenapi],
      {
        openapiName,
        renderOpts,
        alreadyExtractedDescendantSerializers,
        renderedSchemasOpenapi,
      },
    )
  }

  /**
   * @internal
   *
   * returns the method that was provided in the options if it is available.
   * Otherwise, it examines the application's routes to determine
   * a controller method match.
   *
   * If no match is found, a guess is taken as to the correct method
   * based on the name of the controller action. If the action is not
   * a standardized crud action, then `get` will be returned.
   */
  private computedMethod(routes: RouteConfig[]): HttpMethod {
    const route = this.getCurrentRouteConfig(routes)
    return route.httpMethod
  }

  /**
   * @internal
   *
   * Generates the path portion of the openapi payload's
   * "parameters" field for a single endpoint.
   */
  private pathParamsArray(routes: RouteConfig[]): OpenapiParameterResponse[] {
    if (this._pathParams) return this._pathParams

    const extraPathParamDetails: OpenapiPathParams = this.pathParams || {}

    const route = this.getCurrentRouteConfig(routes)
    const pathSegments = route.path
      .split('/')
      .filter(pathSegment => /^:/.test(pathSegment))
      .map(field => {
        const sanitizedField = field.replace(/^:/, '')
        const extraPathParamDetailsForThisParam = extraPathParamDetails[sanitizedField]?.description

        return {
          in: 'path',
          name: sanitizedField,
          required: true,
          description: extraPathParamDetailsForThisParam,
          schema: {
            type: 'string',
          },
        }
      })

    this._pathParams = pathSegments as OpenapiParameterResponse[]

    return this._pathParams
  }
  private _pathParams: OpenapiParameterResponse[]

  /**
   * @internal
   *
   * Takes a guess as to the correct method
   * based on the name of the controller action. If the action is not
   * a standardized crud action, then `get` will be returned.
   */
  private guessHttpMethod() {
    switch (this.action) {
      case 'create':
        return 'post'
      case 'destroy':
        return 'delete'
      case 'update':
        return 'patch'
      default:
        return 'get'
    }
  }

  /**
   * @internal
   *
   * returns the path that was provided in the options if it is available.
   * Otherwise, it examines the application's routes to determine
   * a controller action match.
   *
   * If no match is found, a MissingControllerActionPairingInRoutes exception.
   */
  private computedPath(routes: RouteConfig[]) {
    const route = this.getCurrentRouteConfig(routes)
    return openapiRoute(route.path)
  }

  /**
   * @internal
   *
   * find and memoize the route corresponding to this controller.
   * If no match is found, a MissingControllerActionPairingInRoutes exception.
   */
  private getCurrentRouteConfig(routes: RouteConfig[]) {
    // if the action is update, we want to specifically find the 'patch' route,
    // otherwise we find any route that matches
    const filteredRoutes = routes.filter(routeConfig => {
      const controllerRouteConf = routeConfig as ControllerActionRouteConfig
      return (
        controllerRouteConf.controller === this.controllerClass && controllerRouteConf.action === this.action
      )
    })

    const route =
      this.action === 'update'
        ? filteredRoutes.find(routeConfig => routeConfig.httpMethod === 'patch') || filteredRoutes.at(0)
        : filteredRoutes.at(0)

    if (!route) throw new MissingControllerActionPairingInRoutes(this.controllerClass, this.action)
    return route
  }

  /**
   * @internal
   *
   * Generates the header portion of the openapi payload's
   * "parameters" field for a single endpoint.
   */
  private headersArray({ openapiName }: { openapiName: string }): OpenapiParameterResponse[] {
    const defaultHeaders = this.omitDefaultHeaders ? {} : openapiOpts(openapiName)?.defaults?.headers || {}
    const headers = { ...defaultHeaders, ...(this.headers || []) } as OpenapiHeaders

    return (
      compact(
        Object.keys(headers).map((headerName: string) => {
          const header = headers[headerName]
          if (header === undefined) return null

          const data = {
            in: 'header',
            name: headerName,
            required: header.required,
            description: header.description || headerName,
            schema: {
              type: 'string',
            },
          } as OpenapiParameterResponse

          if (header.schema) {
            data.schema = header.schema
          }

          if (header.format) {
            ;(data.schema as { format: unknown }).format = header.format
          }

          return data
        }),
      ) || []
    )
  }

  /**
   * @internal
   *
   * Generates the header portion of the openapi payload's
   * "parameters" field for a single endpoint.
   */
  private queryArray({
    renderOpts,
  }: {
    openapiName: string
    renderOpts: OpenapiRenderOpts
  }): OpenapiParameterResponse[] {
    const queryParams =
      Object.keys(this.query || ({} as OpenapiQueries)).map((queryName: string) => {
        const queryParam = this.query![queryName]
        let output = {
          in: 'query',
          name: queryName,
          description: queryParam?.description || queryName,
          allowReserved: true,
          ...queryParam,
          schema: {
            type: 'string',
          },
        } as OpenapiParameterResponse

        if (typeof queryParam?.allowEmptyValue === 'boolean') {
          output.allowEmptyValue = queryParam.allowEmptyValue
        }

        if (typeof queryParam?.allowReserved === 'boolean') {
          output.allowReserved = queryParam.allowReserved
        }

        if (queryParam?.schema) {
          output = {
            ...output,
            // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
            schema: new OpenapiSegmentExpander(queryParam.schema, {
              renderOpts,
              target: 'request',
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
            }).render().openapi as any,
          }
        }

        return output
      }) || []

    const paginationName = this.paginate === true ? 'page' : (this.paginate as { query?: string })?.query

    if (paginationName) {
      queryParams.push({
        in: 'query',
        required: false,
        name: paginationName,
        description: 'Page number',
        allowReserved: true,
        schema: {
          type: 'string',
        },
      })
    }

    const cursorPaginationName =
      this.cursorPaginate === true ? 'cursor' : (this.cursorPaginate as { query?: string })?.query
    const scrollPaginationName =
      this.scrollPaginate === true ? 'cursor' : (this.scrollPaginate as { query?: string })?.query

    if (cursorPaginationName || scrollPaginationName) {
      queryParams.push({
        in: 'query',
        required: false,
        name: (cursorPaginationName || scrollPaginationName)!,
        description: 'Pagination cursor',
        allowReserved: true,
        schema: {
          type: ['string', 'null'],
        },
      })
    }

    return queryParams
  }

  /**
   * @internal
   *
   * The content types this endpoint's request body takes: what its
   * `requestBody` option declares in `contentType`, and JSON when it
   * declares none.
   */
  public get requestBodyContentTypes(): readonly OpenapiRequestBodyContentType[] {
    return this._requestBodyContentTypes
  }

  /**
   * @internal
   *
   * Throws when `requestBody.contentType` holds anything Psychic does
   * not take (see `OpenapiRequestBodyContentTypeOption`). The types
   * refuse it first; PsychicApp.init calls this for every routed action,
   * for a declaration that got past them.
   */
  public validateRequestBodyContentTypeOrFail(): void {
    const contentTypes: readonly unknown[] = this.requestBodyContentTypes
    const valid =
      contentTypes.length > 0 &&
      contentTypes.every(contentType =>
        (OPENAPI_REQUEST_BODY_CONTENT_TYPES as readonly unknown[]).includes(contentType),
      )

    if (!valid) throw new InvalidRequestBodyContentType(this.controllerClass, this.action, contentTypes)
  }

  /**
   * @internal
   *
   * Generates the requestBody portion of the endpoint, along with the
   * serializers its schema references (e.g. `{ $serializer: X }`), so
   * that their components are emitted the same way a response's are
   */
  private computedRequestBody(
    routes: RouteConfig[],
    {
      openapiName,
      renderOpts,
    }: {
      openapiName: string
      renderOpts: OpenapiRenderOpts
    },
  ): ReferencedSerializersAndOpenapiRequestBody {
    const method = this.computedMethod(routes)
    if (this.requestBody === null) return { referencedSerializers: [], openapi: this.defaultRequestBody() }

    const httpMethodsThatAllowBody: HttpMethod[] = ['post', 'patch', 'put']
    if (!httpMethodsThatAllowBody.includes(method))
      return { referencedSerializers: [], openapi: this.defaultRequestBody() }

    return this.requestBodyShape({ openapiName, renderOpts })
  }

  /**
   * @internal
   *
   * What computedRequestBody renders for an endpoint whose method
   * takes a body.
   */
  private requestBodyShape(opts: {
    openapiName: string
    renderOpts: OpenapiRenderOpts
  }): ReferencedSerializersAndOpenapiRequestBody {
    const results = this.shouldAutogenerateBody()
      ? this.generateRequestBodyForModel(opts)
      : this.handWrittenRequestBody(opts)

    // an endpoint that takes a form but describes no fields still takes one,
    // and the document has to say so
    if (!results.openapi && this.requestBodyContentTypes.includes(FORM_CONTENT_TYPE))
      return { ...results, openapi: this.requestBodyContent({ type: 'object' }) }

    return results
  }

  /**
   * @internal
   *
   * The rendered request body: one schema, under each content type the
   * endpoint takes. `requestBodySchema` reads it back.
   */
  private requestBodyContent(schema: OpenapiSchemaBody): OpenapiRequestBody {
    return {
      content: Object.fromEntries(
        this.requestBodyContentTypes.map(contentType => [contentType, { schema }]),
      ) as NonNullable<OpenapiRequestBody['content']>,
    }
  }

  private handWrittenRequestBody({
    renderOpts,
  }: {
    renderOpts: OpenapiRenderOpts
  }): ReferencedSerializersAndOpenapiRequestBody {
    const results = new OpenapiSegmentExpander(this.requestBody as OpenapiSchemaBodyShorthand, {
      renderOpts,
      target: 'request',
    }).render()
    let schema = results.openapi

    const bodyPaginationPageParam = (this.paginate as { body: string })?.body
    if (bodyPaginationPageParam) {
      schema = safelyAttachPaginationParamToRequestBodySegment(bodyPaginationPageParam, schema)
    }

    const bodyCursorPaginationParam =
      (this.cursorPaginate as { body: string })?.body ?? (this.scrollPaginate as { body: string })?.body
    if (bodyCursorPaginationParam) {
      schema = safelyAttachCursorPaginationParamToRequestBodySegment(bodyCursorPaginationParam, schema)
    }

    if (!schema) return { referencedSerializers: results.referencedSerializers, openapi: undefined }

    return {
      referencedSerializers: results.referencedSerializers,
      openapi: this.requestBodyContent(schema),
    }
  }

  private defaultRequestBody(): OpenapiRequestBody | undefined {
    const bodyPaginationPageParam = (this.paginate as { body: string })?.body
    const bodyCursorPaginationParam =
      (this.cursorPaginate as { body: string })?.body ?? (this.scrollPaginate as { body: string })?.body

    const paramName = bodyPaginationPageParam || bodyCursorPaginationParam
    if (!paramName) return undefined

    let schema: OpenapiSchemaBody | undefined = undefined

    if (bodyPaginationPageParam) {
      schema = safelyAttachPaginationParamToRequestBodySegment(bodyPaginationPageParam, schema)
    } else if (bodyCursorPaginationParam) {
      schema = safelyAttachCursorPaginationParamToRequestBodySegment(bodyCursorPaginationParam, schema)
    }

    return this.requestBodyContent(schema!)
  }

  /**
   * @internal
   *
   * determine if the requestBody is meant to identify a special shape
   * used when requestBody is proxying off of the model CB. In these cases,
   * an object with "only" and "required" fields can be passed.
   *
   * This method returns true if it detects that this is the case.
   */
  private shouldAutogenerateBody() {
    const body = this.requestBody as OpenapiSchemaRequestBodyForOption<typeof Dream>
    if (!body) return true
    if (body.params) return true
    if (body.only) return true
    if (body.including) return true
    if (body.combining) return true
    if (body.for) return true
    if (body.required && (body as OpenapiSchemaObject).type !== 'object') return true
    return false
  }

  /**
   * @internal
   *
   * Generates a request body by examining the provided model callback.
   * If the callback returns a single model, then all of the params for
   * that model that are safe to ingest will be automatically added to
   * the request body.
   */
  private generateRequestBodyForModel({
    renderOpts,
  }: {
    openapiName: string
    renderOpts: OpenapiRenderOpts
  }): ReferencedSerializersAndOpenapiRequestBody {
    const forDreamClass = (this.requestBody as OpenapiSchemaRequestBodyForOption<typeof Dream>)
      ?.for as typeof Dream
    const dreamClass = forDreamClass || this.getSingleDreamModelClass()
    if (!dreamClass) return { referencedSerializers: [], openapi: this.defaultRequestBody() }

    const { params, only, including, required, combining } = (this.requestBody ||
      {}) as OpenapiSchemaRequestBodyForOption<typeof Dream>

    const source = this.controllerClass.controllerActionPath(this.action)
    const paramsShape = buildDreamRequestBodyShape(
      dreamClass,
      {
        params: params as readonly string[] | undefined,
        only: only as readonly string[] | undefined,
        including: including as readonly string[] | undefined,
        required: required as readonly string[] | undefined,
        combining: combining as Record<string, unknown> | undefined,
        legacyImplicitRequestBodyParams: renderOpts.legacyImplicitRequestBodyParams,
        enumCollector: renderOpts.enumCollector,
      },
      source,
    )

    // When the model-derived shape contributes no properties and no `required`
    // (e.g. the new none-default with no `params`/`only`/`combining`), there is
    // nothing meaningful to advertise. Fall back to `defaultRequestBody()`, which
    // omits the body entirely unless body-level pagination params are present.
    const shapeProperties = (paramsShape as { properties?: Record<string, unknown> }).properties
    const shapeRequired = (paramsShape as { required?: unknown }).required
    if (Object.keys(shapeProperties ?? {}).length === 0 && !shapeRequired) {
      return { referencedSerializers: [], openapi: this.defaultRequestBody() }
    }

    const results = new OpenapiSegmentExpander(paramsShape, {
      renderOpts,
      target: 'request',
      source,
    }).render()
    let processedSchema = results.openapi

    const bodyPaginationPageParam = (this.paginate as { body: string })?.body
    if (bodyPaginationPageParam) {
      processedSchema = safelyAttachPaginationParamToRequestBodySegment(
        bodyPaginationPageParam,
        processedSchema,
      )
    }

    const bodyCursorPaginationParam =
      (this.cursorPaginate as { body: string })?.body ?? (this.scrollPaginate as { body: string })?.body
    if (bodyCursorPaginationParam) {
      processedSchema = safelyAttachCursorPaginationParamToRequestBodySegment(
        bodyCursorPaginationParam,
        processedSchema,
      )
    }

    return {
      referencedSerializers: results.referencedSerializers,
      openapi: this.requestBodyContent(processedSchema),
    }
  }

  /**
   * @internal
   *
   * Generates the responses portion of the endpoint
   */
  private parseResponses({
    openapiName,
    renderOpts,
  }: {
    openapiName: string
    renderOpts: OpenapiRenderOpts
  }): ReferencedSerializersAndOpenapiResponses {
    let responseData: OpenapiResponses = {}
    const rendererOpts: OpenapiBodySegmentRendererOpts = {
      renderOpts,
      target: 'response',
    }

    const automaticSuccessStatus = this.automaticSuccessStatus
    let serializersAppearingInHandWrittenOpenapi: SerializerArray = []

    if (automaticSuccessStatus !== undefined) {
      if (this.status === 204) {
        responseData = {
          204: {
            description: this.defaultResponseDescription(automaticSuccessStatus),
            $ref: '#/components/responses/NoContent',
          },
        }
      } else {
        const parsingResults = this.parseSerializerResponseShape({ renderOpts })

        serializersAppearingInHandWrittenOpenapi = [
          ...serializersAppearingInHandWrittenOpenapi,
          ...parsingResults.referencedSerializers,
        ]

        responseData = {
          [automaticSuccessStatus]: {
            ...parsingResults.openapi,
            description: this.defaultResponseDescription(automaticSuccessStatus),
          },
        }
      }
    }

    Object.keys(this.responses || {}).forEach(statusCode => {
      const statusCodeInt: HttpStatusCodeNumber = parseInt(statusCode) as HttpStatusCodeNumber
      const response = cloneDeepSafe(
        this.responses![statusCodeInt] as OpenapiSchemaBodyShorthand & { description?: string },
        obj => obj,
      )
      responseData[statusCodeInt] ||= { description: statusDescription(statusCodeInt) } as OpenapiContent
      const statusResponse: OpenapiContent = responseData[statusCodeInt] as OpenapiContent
      const results = new OpenapiSegmentExpander(response, rendererOpts).render()
      const openapi = results.openapi

      serializersAppearingInHandWrittenOpenapi = [
        ...serializersAppearingInHandWrittenOpenapi,
        ...results.referencedSerializers,
      ]

      const openapiKeys = isObject(openapi) ? Object.keys(openapi as object) : []

      if (
        intersection(openapiKeys, ['type', '$ref', 'allOf', 'anyOf', 'oneOf', 'contentType']).length === 0
      ) {
        openapiKeys.forEach(
          key => (statusResponse[key as keyof typeof statusResponse] = openapi[key as keyof typeof openapi]),
        )
        //
      } else if (openapi['contentType' as keyof typeof openapi]) {
        const contentTypes: OpenapiFormats[] = [openapi['contentType' as keyof typeof openapi]].flat()
        const openapiWithoutContentType = { ...openapi }
        delete openapiWithoutContentType['contentType' as keyof typeof openapi]

        statusResponse.content = contentTypes.reduce(
          (content, contentType) => {
            content![contentType] = {
              schema: openapiWithoutContentType,
            }
            return content
          },
          {} as OpenapiContent['content'],
        )!
        //
      } else {
        statusResponse.content = {
          'application/json': {
            schema: openapi,
          },
        }
      }
    })

    const psychicAndConfigLevelDefaults = cloneDeepSafe(this.defaultResponses(openapiName), obj => obj)

    Object.keys(psychicAndConfigLevelDefaults).forEach(key => {
      if (!responseData[key as keyof typeof responseData]) {
        const data = psychicAndConfigLevelDefaults[key as keyof typeof psychicAndConfigLevelDefaults]

        switch (key) {
          case 'summary':
          case 'description':
            responseData[key] = data as string
            break
          default:
            responseData[key as unknown as number] = data as
              | OpenapiContent
              | OpenapiSchemaExpressionRef
              | { description: string }
        }
      }
    })

    return {
      referencedSerializers: serializersAppearingInHandWrittenOpenapi,
      openapi: responseData,
    }
  }

  private defaultResponseDescription(statusCodeInt: HttpStatusCodeNumber) {
    return this.defaultResponse?.description || statusDescription(statusCodeInt)
  }

  /**
   * @internal
   *
   * The default responses the named OpenAPI document adds to this
   * endpoint: Psychic's own, replaced and extended by the document's
   * `defaults.responses`, or none when `omitDefaultResponses` is set.
   * parseResponses adds each one whose status the endpoint does not
   * document itself.
   */
  private defaultResponses(openapiName: string): OpenapiResponses {
    if (this.omitDefaultResponses) return {}

    return {
      ...DEFAULT_OPENAPI_RESPONSES,
      ...(openapiOpts(openapiName)?.defaults?.responses || {}),
    }
  }

  /**
   * @internal
   *
   * Returns the default status code that should be used
   * if it was not passed.
   */
  private get defaultStatus(): HttpStatusCodeNumber {
    if (!this.dreamsOrSerializers) return 204
    return 200
  }

  /**
   * @internal
   *
   * The status of the success response Psychic writes automatically
   * into the OpenAPI document: the `status` option, else the default
   * status (200 with a model, view model or serializer, 204 without
   * one). Undefined when `responses` declares a 200, 201 or 204, which
   * replaces the automatic success response.
   */
  private get automaticSuccessStatus(): HttpStatusCodeNumber | undefined {
    const didUserProvideSuccessOpenapi =
      this.responses?.['200'] || this.responses?.['201'] || this.responses?.['204']

    if (didUserProvideSuccessOpenapi) return undefined
    return this.status || this.defaultStatus
  }

  /**
   * @internal
   *
   * The success statuses the endpoint's own decorator documents: the
   * automatic success response's (see `automaticSuccessStatus`) and
   * the 2xx statuses `responses` declares. Every OpenAPI document the
   * endpoint is in shows them, whatever its `defaults.responses`.
   */
  private get decoratorSuccessStatuses(): Set<number> {
    const statuses = new Set<number>(successStatuses(Object.keys(this.responses || {})))

    const automaticSuccessStatus = this.automaticSuccessStatus
    if (automaticSuccessStatus !== undefined) statuses.add(automaticSuccessStatus)

    return statuses
  }

  /**
   * @internal
   *
   * The status `this.respond(...)` sends: one of the success statuses
   * the decorator documents (see `decoratorSuccessStatuses`), which
   * every OpenAPI document the endpoint is in shows, so the response
   * passes validation against each of them. It is the `status` option
   * when the decorator documents it, else 200 when it documents a 200,
   * else the lowest, e.g. 204 for a decorator with no model, view
   * model, serializer or `status`, or 201 when `responses` declares
   * only a 201. A 200, 201 or 204 in `responses` replaces the
   * automatic success response, so `status` is then documented only
   * when `responses` declares it too.
   *
   * A 2xx that a document's `defaults.responses` adds is never sent:
   * the status comes from the endpoint's own decorator.
   */
  public respondStatus(): HttpStatusCodeNumber {
    const decoratorStatuses = this.decoratorSuccessStatuses

    const preferredStatus = this.status || 200
    if (decoratorStatuses.has(preferredStatus)) return preferredStatus

    // never empty: without a declared 200, 201 or 204 there is an automatic
    // success response
    const [lowestSuccessStatus] = [...decoratorStatuses].sort((a, b) => a - b)
    return (lowestSuccessStatus ?? preferredStatus) as HttpStatusCodeNumber
  }

  /**
   * @internal
   *
   * returns a ref object for the callback passed to the
   * Openapi decorator.
   */
  private parseSerializerResponseShape({
    renderOpts,
  }: {
    renderOpts: OpenapiRenderOpts
  }): ReferencedSerializersAndOpenapiContent {
    const serializerClasses = this.extractSerializerFromSerializableArgument()
    if (!serializerClasses)
      return {
        referencedSerializers: [],
        openapi: { description: 'no content' },
      }

    if (serializerClasses.length > 1) {
      return this.parseMultiEntitySerializerResponseShape(serializerClasses, { renderOpts })
    }

    return this.parseSingleEntitySerializerResponseShape(serializerClasses[0]!, { renderOpts })
  }

  /**
   * @internal
   *
   * Parses serializer response when @Openapi decorator was called
   * with a non-array entity for the cb return value, i.e.
   *
   * ```ts
   * @Openapi(() => User)
   * public show() {...}
   * ```
   */
  private parseSingleEntitySerializerResponseShape(
    serializer: DreamModelSerializerType | SimpleObjectSerializerType,
    {
      renderOpts,
    }: {
      renderOpts: OpenapiRenderOpts
    },
  ): ReferencedSerializersAndOpenapiContent {
    if (serializer === undefined) {
      throw new OpenApiFailedToLookupSerializerForEndpoint(this.controllerClass, this.action)
    }
    if (!DreamApp.system.isDreamSerializer(serializer)) {
      throw new OpenApiSerializerForEndpointNotAFunction(this.controllerClass, this.action, serializer)
    }

    const serializerOpenapiRenderer = new SerializerOpenapiRenderer(serializer, renderOpts)

    return {
      // TODO: pass in the already-rendered schemas so we can avoid duplicative processing of serializers
      referencedSerializers: serializerOpenapiRenderer.renderedOpenapi().referencedSerializers,
      openapi: this.applyOpenapiShapeDeclarations(serializerOpenapiRenderer.serializerRef),
    }
  }

  /**
   * @internal
   *
   * takes a base serializer object (i.e. { $ref: '#/components/schemas/MySerializer' })
   * and transforms it based on the openapi renderer options.
   *
   * if many, it will return an array of this serializer object.
   * if paginate, it will return a pagination object with an array of this serializer object
   * if defaultResponse.maybeNull is set, it will optionally return null as well (only for non-many and non-paginate cases)
   */
  private baseSchemaForSerializerObject(serializerObject: OpenapiSchemaBody) {
    if (this.paginate)
      return {
        type: 'object',
        required: ['recordCount', 'pageCount', 'currentPage', 'results'],
        properties: {
          recordCount: {
            type: 'number',
          },
          pageCount: {
            type: 'number',
          },
          currentPage: {
            type: 'number',
          },
          results: {
            type: 'array',
            items: serializerObject,
          },
        },
      }

    if (this.cursorPaginate || this.scrollPaginate)
      return {
        type: 'object',
        required: ['cursor', 'results'],
        properties: {
          cursor: {
            type: ['string', 'null'],
          },
          results: {
            type: 'array',
            items: serializerObject,
          },
        },
      }

    if (this.many)
      return {
        type: 'array',
        items: serializerObject,
      }

    if (this.defaultResponse?.maybeNull) return { anyOf: [serializerObject, { type: 'null' }] }

    return serializerObject
  }

  /**
   * @internal
   *
   * Parses serializer response when @Openapi decorator was called
   * with an array entity for the cb return value, i.e.
   *
   * ```ts
   * @Openapi(() => [Comment, Reply])
   * public responses() {...}
   * ```
   */
  private parseMultiEntitySerializerResponseShape(
    serializers: (DreamModelSerializerType | SimpleObjectSerializerType)[],
    {
      renderOpts,
    }: {
      renderOpts: OpenapiRenderOpts
    },
  ): ReferencedSerializersAndOpenapiContent {
    const anyOf: OpenapiSchemaExpressionAnyOf = { anyOf: [] }

    serializers.forEach(serializer => {
      if (!DreamApp.system.isDreamSerializer(serializer))
        throw new NonSerializerDerivedInOpenapiEndpointRenderer(this.controllerClass, this.action, serializer)
    })

    const sortedSerializerClasses = sortBy(
      serializers,
      serializer => new SerializerOpenapiRenderer(serializer, renderOpts).openapiName,
    )

    let referencedSerializers: (DreamModelSerializerType | SimpleObjectSerializerType)[] = []

    sortedSerializerClasses.forEach(serializer => {
      const serializerOpenapiRenderer = new SerializerOpenapiRenderer(serializer, renderOpts)

      anyOf.anyOf.push(serializerOpenapiRenderer.serializerRef)

      referencedSerializers = [
        ...referencedSerializers,
        // TODO: pass in the already-rendered schemas so we can avoid duplicative processing of serializers
        ...serializerOpenapiRenderer.renderedOpenapi().referencedSerializers,
      ]
    })

    return { referencedSerializers, openapi: this.applyOpenapiShapeDeclarations(anyOf) }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private applyOpenapiShapeDeclarations(schema: any): OpenapiContent {
    return {
      content: {
        'application/json': {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-explicit-any
          schema: this.baseSchemaForSerializerObject(schema) as any,
        },
      },
      description: this.description || this.action,
    }
  }

  /**
   * @internal
   *
   * Returns the serializer class either attached directly
   * to this OpenapiEndpointRenderer, or else travels through the
   * attached dream or view model to identify a serializer
   * match.
   */

  private extractSerializerFromSerializableArgument():
    | (DreamModelSerializerType | SimpleObjectSerializerType)[]
    | null {
    if (this.status === 204) return null
    if (this.openapiResponseProvidedForStatus(this.status)) return null
    if (!this.dreamsOrSerializers) return null

    const serializers = compact(
      [this.dreamsOrSerializers]
        .flat()
        .map(s => this.getSerializerClass(s))
        .flat(),
    )

    serializers.forEach(serializer => {
      if (!DreamApp.system.isDreamSerializer(serializer))
        throw new NonSerializerDerivedInOpenapiEndpointRenderer(this.controllerClass, this.action, serializer)
    })

    return serializers
  }

  private openapiResponseProvidedForStatus(status: HttpStatusCodeNumber | undefined): boolean {
    if (status === undefined) return false
    return !!this.responses?.[status]
  }

  /**
   * @internal
   *
   * Returns the dream model provided to the callback function.
   * If the callback function does not return a single dream model,
   * then this method will return null.
   */
  private getSingleDreamModelClass(): typeof Dream | null {
    if (!this.dreamsOrSerializers) return null
    if (Array.isArray(this.dreamsOrSerializers)) return null

    if ((this.dreamsOrSerializers as unknown as typeof Dream)?.isDream) {
      return this.dreamsOrSerializers as unknown as typeof Dream
    }

    return null
  }

  /**
   * @internal
   *
   * Uses the provided entity to resolve to a serializer class.
   */
  private getSerializerClass(
    dreamOrSerializerOrViewModel:
      | typeof Dream
      | ViewModelClass
      | DreamModelSerializerType
      | SimpleObjectSerializerType,
  ): (DreamModelSerializerType | SimpleObjectSerializerType)[] {
    if (DreamApp.system.isDreamSerializer(dreamOrSerializerOrViewModel)) {
      return [dreamOrSerializerOrViewModel] as (DreamModelSerializerType | SimpleObjectSerializerType)[]
    }

    return DreamApp.system.inferSerializersFromDreamClassOrViewModelClass(
      dreamOrSerializerOrViewModel as typeof Dream | ViewModelClass,
      this.serializerKey,
    )
  }
}

export class MissingControllerActionPairingInRoutes extends Error {
  constructor(
    private controllerClass: typeof PsychicController,
    private action: string,
  ) {
    super()
  }
  public override get message() {
    return `
OpenAPI decorator has been applied to method '${this.action}' in '${this.controllerClass.name}',
but no route maps to this method in your conf/routes.ts file.

Either remove the @OpenAPI decorator for '${this.action}', or add a route to the
routes file which will direct to this controller class and method.`
  }
}

export interface OpenapiEndpointRendererOpts<
  I extends DreamSerializable | DreamSerializableArray | undefined = undefined,
  ForOption extends typeof Dream = typeof Dream,
> {
  /**
   * when true, it will render an openapi document which produces an array of serializables,
   * rather than a single one.
   */
  many?: boolean

  /**
   * when true, it will render an openapi document which
   * produces an object containing pagination data. This
   * output is formatted to match the format returned
   * when calling the `paginate` method
   * within Dream, i.e.
   *
   * ```ts
   * \@OpenAPI(Post, {
   *   paginate: true,
   *   status: 200,
   * })
   * public async index() {
   *   const page = this.castParam('page', 'integer', { allowNull: true })
   *   const posts = await Post.where(...).paginate({ pageSize: 100, page })
   *   this.ok(posts)
   * }
   * ```
   */
  paginate?: boolean | CustomPaginationOpts

  /**
   * when true, it will render an openapi document which
   * produces an object containing cursorPagination data. This
   * output is formatted to match the format returned
   * when calling the `cursorPaginate` method
   * within Dream, i.e.
   *
   * ```ts
   * \@OpenAPI(Post, {
   *   cursorPaginate: true,
   *   status: 200,
   * })
   * public async index() {
   *   const cursor = this.castParam('cursor', 'string', { allowNull: true })
   *   const posts = await Post.where(...).cursorPaginate({ pageSize: 100, cursor })
   *   this.ok(posts)
   * }
   * ```
   */
  cursorPaginate?: boolean | CustomCursorPaginationOpts

  /**
   * @deprecated Use `cursorPaginate` instead. This option is deprecated in favor of the `cursorPaginate` option.
   *
   * when true, it will render an openapi document which
   * produces an object containing scrollPagination data. This
   * output is formatted to match the format returned
   * when calling the `scrollPaginate` method
   * within Dream, i.e.
   *
   * ```ts
   * \@OpenAPI(Post, {
   *   scrollPaginate: true,
   *   status: 200,
   * })
   * public async index() {
   *   const cursor = this.castParam('cursor', 'string', { allowNull: true })
   *   const posts = await Post.where(...).scrollPaginate({ pageSize: 100, cursor })
   *   this.ok(posts)
   * }
   * ```
   */
  scrollPaginate?: boolean | CustomCursorPaginationOpts

  /**
   * specify path params. This is usually not necessary, since path params
   * are automatically computed for your endpoint by matching against the
   * corresponding routes.ts entry.
   *
   * ```ts
   * \@OpenAPI(User, {
   *    status: 204,
   *    pathParams: { id: { description: 'The ID of the User' } },
   *  })
   * ```
   */
  pathParams?: OpenapiPathParams

  /**
   * specify additional headers for this request
   *
   * ```ts
   * \@OpenAPI(User, {
   *    status: 204,
   *    headers: {
   *      myDate: {
   *        required: true,
   *        description: 'my date',
   *        format: 'date'
   *      }
   *    }
   *  })
   * ```
   */
  headers?: OpenapiHeaders

  /**
   * specify query parameters for the request
   *
   * ```ts
   * \@OpenAPI(User, {
   *    status: 204,
   *    query: {
   *      search: {
   *        required: false,
   *        description: 'my query param',
   *        schema: {
   *          type: 'string',
   *        },
   *        allowReserved: true,
   *        allowEmptyValue: true,
   *      },
   *    },
   *  })
   * ```
   */
  query?: OpenapiQueries

  /**
   * specify the shape of the request body. For POST, PATCH, and PUT,
   * this will automatically be done for you if you provide a Dream
   * class as the first argument. Otherwise, you can specify this
   * manually, like so:
   *
   * ```ts
   * \@OpenAPI(User, {
   *    status: 204,
   *    requestBody: {
   *      type: 'object',
   *      properties: {
   *        myFiend: 'string',
   *      }
   *    }
   *  })
   * ```
   *
   * The body is JSON unless `contentType` says otherwise. For a form,
   * such as the one Twilio posts to a webhook:
   *
   * ```ts
   * \@OpenAPI({
   *    status: 204,
   *    requestBody: {
   *      contentType: 'application/x-www-form-urlencoded',
   *      type: 'object',
   *      required: ['From'],
   *      properties: {
   *        From: 'string',
   *        Body: 'string',
   *        NumMedia: 'integer',
   *      }
   *    }
   *  })
   * ```
   */
  requestBody?:
    | ((OpenapiSchemaRequestBodyShorthandWithFor | OpenapiSchemaRequestBodyForOption<I, ForOption>) & {
        /**
         * What the endpoint takes: `'application/json'`, which is what it
         * takes when this is left out, `'application/x-www-form-urlencoded'`
         * (a form), or a list of both. The OpenAPI document says the same.
         *
         * It works beside either way of describing the body: written out, or
         * taken from a model (`{ contentType, params: ['name'] }`).
         *
         * ### An endpoint that takes a form
         *
         * - The form is parsed even in an app whose `psy.set('json', …)`
         *   leaves forms out of `enableTypes`, up to that setting's
         *   `formLimit`.
         * - Everything in a form is text, so each value is converted to the
         *   type declared for it: `NumMedia=2` arrives in params as the
         *   number 2, as it would from JSON. A value that does not fit is
         *   answered with a 400 when the endpoint validates its request body;
         *   when it does not, the value stays text and the others are still
         *   converted. A number is written in plain decimal: a space and
         *   `0x10` do not fit.
         * - An empty value is null for a type that takes null, such as a
         *   nullable date or enum, unless the type takes an empty string too:
         *   for `['string', 'null']` it stays `''`.
         * - Under `anyOf` or `oneOf`, a value is converted as the branch it
         *   fits declares, and stays text where a branch takes it as text.
         * - One value for a declared array becomes a one-item array, since a
         *   form sends one checked box as `amenities=wifi`; `amenities=`
         *   becomes an empty one, also where the array is nullable. This is for
         *   the body's own properties: an array inside a nested object needs
         *   `pet[treats][]=fish`.
         * - JSON is answered with a 415, unless the list names it too. JSON is
         *   never converted, on an endpoint that takes both either.
         *
         * Declare a list of more than 20 items as JSON instead: the form
         * parser turns a longer one into an object, which does not fit a
         * declared array.
         *
         * A dot in a field's name nests: the form parser reads
         * `hub.mode=subscribe` as `hub[mode]=subscribe`. Declare the field as
         * `hub: { type: 'object', properties: { mode: 'string' } }`. One
         * declared as `'hub.mode'` never arrives.
         *
         * ### Checking a webhook's signature
         *
         * `this.ctx.request.rawBody` is the body as it was sent. Compute the
         * signature from it, not from params, whose values are converted
         * (`007` becomes 7).
         *
         * ### What this does not cover
         *
         * It describes controller actions. A Koa middleware, mounted or given
         * to a route, has no declaration, and gets what the `json` setting's
         * `enableTypes` parses. Multipart forms and raw text are not parsed by
         * Psychic, and are neither refused nor converted here.
         *
         * To refuse a form sent to an endpoint that does not declare one, see
         * `PsychicApp#refuseUndeclaredForms`.
         */
        contentType?: OpenapiRequestBodyContentTypeOption
      })
    | null

  /**
   * an array of tag names you wish to apply to this endpoint.
   * tag names will determine placement of this request within
   * the swagger editor, which is used for previewing openapi
   * documents.
   *
   * ```ts
   * \@OpenAPI(User, {
   *    status: 204,
   *    tags: ['users']
   *  })
   * ```
   */
  tags?: string[]

  /**
   * The top-level description for this endpoint.
   *
   * ```ts
   * \@OpenAPI(User, {
   *    status: 204,
   *    description: 'my endpoint description'
   *  })
   * ```
   */
  description?: string

  /**
   * The top-level summary for this endpoint.
   *
   * ```ts
   * \@OpenAPI(User, {
   *    status: 204,
   *    summary: 'my endpoint summary'
   *  })
   * ```
   */
  summary?: string

  /**
   * the security requirements for this endpoint, rendered on its
   * operation in the OpenAPI document, where they apply instead of
   * the document's `defaults.security` from `psy.set('openapi', ...)`.
   * This documents authentication; Psychic does not enforce it.
   *
   * It is an array, as in the OpenAPI document. Each entry maps
   * the name of a scheme in `defaults.securitySchemes` to the
   * scopes it requires (`[]` for a scheme without scopes, such as
   * bearer auth). Pass `security: []` for an endpoint that
   * requires none.
   *
   * ```ts
   * \@OpenAPI(User, {
   *    status: 204,
   *    security: [{ customAuth: [] }],
   *  })
   * ```
   */
  security?: OpenapiSecurity

  /**
   * a list of responses to provide for this endpoint. Only
   * provide this if you intend to override the automatic
   * response generation mechanisms built into Psychic.
   *
   * ```ts
   * \@OpenAPI(User, {
   *    status: 201,
   *    responses: {
   *      201: {
   *        type: 'string'
   *      }
   *    }
   *  })
   * ```
   */
  responses?: OpenapiResponsesOption

  /**
   * enables you to augment the default response that Psychic
   * renders. This enables you to allow Psychic to mix in your
   * custom options with the default response it provides.
   *
   * ```ts
   * \@OpenAPI(User, {
   *    status: 201,
   *    defaultResponse: {
   *      description: 'my custom description',
   *    }
   *  })
   * ```
   */
  defaultResponse?: OpenapiEndpointRendererDefaultResponseOption

  /**
   * provide a custom serializerKey to specify which
   * serializer should be used when rendering your
   * serializable entity, i.e.
   *
   * ```ts
   * \@OpenAPI(User, {
   *    status: 201,
   *    many: true,
   *    serializerKey: 'summary'
   *  })
   * ```
   */
  serializerKey?: I extends undefined
    ? never
    : I extends DreamSerializableArray
      ? DreamOrViewModelClassSerializerArrayKeys<I>
      : I extends typeof Dream | ViewModelClass
        ? DreamOrViewModelClassSerializerKey<I>
        : never

  /**
   * the status code that your endpoint will render
   * when it succeeds. It sets the status of the success
   * response Psychic writes automatically into the OpenAPI document
   * (it writes none when `responses` declares a 200, 201 or 204).
   * When not passed, the document gives that response a 200
   * when a model, view model or serializer is passed to the
   * decorator, and a 204, with no content, when none is.
   *
   * `this.respond(...)` sends a success status the document
   * shows: this status when the document shows it, else 200
   * when the document shows a 200, else the lowest success
   * status the document shows. This status is not shown when
   * `responses` declares a 200, 201 or 204 but not this status,
   * e.g. with `status: 201` and `responses` declaring only a
   * 200, `this.respond(...)` sends 200. The document's success
   * statuses include any 2xx its `defaults.responses` adds,
   * unless `omitDefaultResponses` is set; for a controller in
   * several OpenAPI documents, they are those every one of them
   * shows. On a 204, `this.respond()` sends no body, and passing
   * it data throws, since a 204 cannot carry a body. Other
   * render helpers send their own status whatever this is set
   * to, e.g. `this.ok(...)` sends 200 and `this.noContent()`
   * sends 204.
   *
   * ```ts
   * \@OpenAPI(User, {
   *    status: 201,
   *  })
   * ```
   */
  status?: HttpStatusCodeNumber

  /**
   * Whether or not to omit the default headers provided
   * by your Psychic and your application. When set to true,
   * you will have to manually specify all headers that
   * are required for this endpoint.
   *
   * ```ts
   * \@OpenAPI(User, {
   *    omitDefaultHeaders: true
   *  })
   * ```
   */
  omitDefaultHeaders?: boolean

  /**
   * Whether or not to omit the default response provided
   * by your Psychic and your application. When set to true,
   * you will have to manually specify the response shape.
   *
   * ```ts
   * \@OpenAPI(User, {
   *    omitDefaultResponses: true
   *  })
   * ```
   */
  omitDefaultResponses?: boolean

  /**
   * add validation to this openapi document. This
   * will inform psychic whether or not to automatically
   * validate the various segments of a request or response
   * based on what has been provided in this document.
   *
   * ```ts
   * {
   *   ...
   *   validate: {
   *     requestBody: true,
   *     query: true,
   *     headers: true,
   *     responseBody: AppEnv.isTest,
   *     ajvOptions: {
   *        ... // custom options to provide to the underlying ajv instance
   *     }
   *   }
   * }
   * ```
   */
  validate?: OpenapiValidateOption | undefined

  /**
   * when true, responses from this endpoint are serialized with
   * fast-json-stringify, compiled from the response schema the
   * OpenAPI document gives the status being sent, which is
   * faster than `JSON.stringify`. Defaults to `false`, which
   * serializes with `JSON.stringify`. The actions `psy g:resource`
   * generates set it to `true`.
   *
   * Even when true, a response whose status has no response
   * schema in the OpenAPI document is serialized with
   * `JSON.stringify`, e.g. `this.ok(...)` from an endpoint whose
   * document shows no 200, or `this.respond(...)` from an
   * endpoint with `status: 200` and no model, view model or
   * serializer, whose success response the document describes
   * with no content. So is the data of an `HttpError` when it is
   * a string, number or boolean, e.g. `this.conflict('taken')` or
   * `this.badRequest(false)`, which is sent as that value whatever
   * the schema for the error's status describes; object or array
   * data (a rendered serializer included) goes through that
   * schema.
   *
   * Serializing through the schema drops keys the schema does
   * not declare, coerces values that do not match it (a `null`
   * where a string is declared is sent as `""`, and a `null`
   * where an object is declared as `{}`), and throws when a
   * required property is missing. When a response's shape looks
   * wrong, compare the data with the schema, or set this to
   * `false` to see the data as rendered.
   *
   * ```ts
   * \@OpenAPI(User, {
   *    status: 200,
   *    fastJsonStringify: true,
   *  })
   * ```
   */
  fastJsonStringify?: boolean
}

export type OpenapiValidateOption = {
  /**
   * set to true to validate the request body against the openapi schema
   */
  requestBody?: boolean

  /**
   * set to true to validate the response body against the openapi schema
   */
  responseBody?: boolean

  /**
   * set to true to validate the request headers against the openapi schema
   */
  headers?: boolean

  /**
   * set to true to validate the request query against the openapi schema
   */
  query?: boolean

  /**
   * set to true if you want everything to be
   * validated against the openapi schema, or to
   * false if you want nothing validated. When set,
   * `all` overrides the per-target flags
   * (`requestBody`, `responseBody`, `headers`,
   * `query`), so `{ all: false, requestBody: true }`
   * validates nothing.
   */
  all?: boolean

  /**
   * custom options to provide to the Ajv instance
   * used under the hood to validate the openapi
   * schema. `init` receives that instance before
   * the schema is compiled, so it can add a custom
   * format with `ajv.addFormat`.
   *
   * A format added in `init` is checked only by the
   * request and response validators of this OpenAPI
   * document or `@OpenAPI` endpoint. The
   * declared-shape check that `paramsFor`,
   * `extractParams` and `Params.for` run on a
   * `@deco.JSON` value, or on a `@deco.Virtual` or
   * `@deco.Encrypted` value whose shape is an
   * object, an array of objects or a composition
   * (the same check `@rvoh/dream` runs on every
   * save of a `@deco.JSON` or `@deco.Encrypted`
   * value), knows only Dream's built-in formats
   * (the `ajv-formats` formats, such as `date`,
   * `email` and `uuid`, and `decimal` and `bigint`)
   * and accepts any value for another `format`.
   * Those three methods check a primitive
   * `@deco.Virtual` or `@deco.Encrypted` shape only
   * by its cast and its declared enum, so a `date`,
   * `date-time` or `uuid` format is checked by the
   * cast and any other `format`, `email` included,
   * is not.
   */
  ajvOptions?: ValidateOpenapiSchemaOptions
}

export type CustomPaginationOpts =
  | {
      /**
       * if provided, a query param will be added to the
       * openapi spec with the name provided.
       *
       * ```ts
       * @OpenAPI(Post, {
       *   paginate: {
       *     query: 'page'
       *   },
       * })
       * public async index() {
       *   this.ok(
       *     await this.currentUser
       *      .associationQuery('posts')
       *      .paginate({
       *        page: this.castParam('page', 'integer', { allowNull: true })
       *      })
       *   )
       * }
       * ```
       */
      query: string
    }
  | {
      /**
       * if provided, a requestBody field will be added
       * to the openapi spec with the name provided.
       *
       * ```ts
       * @OpenAPI(Post, {
       *   paginate: {
       *     body: 'page'
       *   },
       * })
       * public async index() {
       *   this.ok(
       *     await this.currentUser
       *      .associationQuery('posts')
       *      .paginate({
       *        page: this.castParam('page', 'integer', { allowNull: true })
       *      })
       *   )
       * }
       * ```
       */
      body: string
    }

export type CustomCursorPaginationOpts =
  | {
      /**
       * if provided, a query param will be added to the
       * openapi spec with the name provided.
       *
       * ```ts
       * @OpenAPI(Post, {
       *   cursorPaginate: {
       *     query: 'cursor'
       *   },
       * })
       * public async index() {
       *   this.ok(
       *     await this.currentUser
       *      .associationQuery('posts')
       *      .cursorPaginate({
       *        cursor: this.castParam('page', 'string', { allowNull: true })
       *      })
       *   )
       * }
       * ```
       */
      query: string
    }
  | {
      /**
       * if provided, a requestBody field will be added
       * to the openapi spec with the name provided.
       *
       * ```ts
       * @OpenAPI(Post, {
       *   cursorPaginate: {
       *     body: 'page'
       *   },
       * })
       * public async index() {
       *   this.ok(
       *     await this.currentUser
       *      .associationQuery('posts')
       *      .cursorPaginate({
       *        cursor: this.castParam('page', 'string', { allowNull: true })
       *      })
       *   )
       * }
       * ```
       */
      body: string
    }

export interface OpenapiEndpointRendererDefaultResponseOption {
  description?: string
  maybeNull?: boolean
}

/**
 * @internal
 *
 * Predecessor map used to decrement a depth counter inside recursive
 * `$dream` shorthand types. Capped at 3 levels of `$dream`-aware
 * recursion; beyond that the shape falls back to the unconstrained
 * Dream-side `OpenapiSchemaPropertiesShorthand` and accepts but does
 * not narrow further nesting.
 */
type DreamShorthandPrev = [never, 0, 1, 2, 3]

/**
 * Nested model-derived request-body shorthand. Same shape as the
 * top-level model-driven `requestBody` (with `for:` naming the model),
 * but usable at any nesting site — inside `combining`, inside raw
 * `properties` of a non-model body, and inside `items` of an array.
 *
 * Mirrors the response-side `$serializable` / `$serializer` keys
 * recognized by `OpenapiSegmentExpander`, but expands via param-safe
 * column derivation instead of serializer resolution.
 *
 * `for:` at this nesting position is request-only at the type level.
 * Response shorthand types do not include it.
 *
 * ```ts
 * @OpenAPI(ActionPlan, {
 *   requestBody: {
 *     including: ['type', 'clientId'],
 *     combining: {
 *       planItems: {
 *         type: 'array',
 *         items: { for: ActionItem, required: ['title', 'type'] },
 *       },
 *     },
 *   },
 * })
 * ```
 */
export type OpenapiSchemaNestedFor<Depth extends 0 | 1 | 2 | 3 = 3> = {
  for: typeof Dream
  params?: readonly string[]
  /**
   * @deprecated Use `params` instead. `only` remains as a compatibility alias
   * for apps written before `extractParams` made request params explicit.
   */
  only?: readonly string[]
  including?: readonly string[]
  required?: readonly string[]
  combining?: Depth extends 0
    ? OpenapiSchemaPropertiesShorthand
    : OpenapiSchemaRequestPropertiesShorthandWithFor<DreamShorthandPrev[Depth] & (0 | 1 | 2 | 3)>
}

/**
 * Property-shorthand record (request-only) whose values may be any of
 * the existing Dream-side body shorthands OR a nested `for:` sentinel.
 * Used as the type of `combining` and as the value type of nested
 * `properties` / `items` in request bodies.
 *
 * `for:`-aware recursion is depth-bounded (cap = 3); past the cap the
 * value type falls back to the unconstrained Dream-side shorthand to
 * avoid TypeScript "type instantiation is excessively deep" errors.
 */
export interface OpenapiSchemaRequestPropertiesShorthandWithFor<Depth extends 0 | 1 | 2 | 3 = 3> {
  [key: string]: OpenapiSchemaRequestBodyShorthandWithFor<Depth> | OpenapiShorthandPrimitiveTypes
}

/**
 * Body-shorthand value (request-only) — a Dream-side shorthand OR a
 * nested `for:` sentinel OR an object/array shape whose nested values
 * may themselves contain `for:`. Recurses through `items` and
 * `properties` with a bounded depth.
 */
export type OpenapiSchemaRequestBodyShorthandWithFor<Depth extends 0 | 1 | 2 | 3 = 3> =
  | OpenapiSchemaBodyShorthand
  | OpenapiSchemaNestedFor<Depth>
  | {
      type: 'array' | readonly ['array', 'null'] | readonly ['null', 'array']
      items: OpenapiSchemaRequestBodyShorthandWithFor<Depth>
      description?: string
    }
  | {
      type: 'object' | readonly ['object', 'null'] | readonly ['null', 'object']
      properties?: OpenapiSchemaRequestPropertiesShorthandWithFor<Depth>
      required?: readonly string[]
      description?: string
      additionalProperties?: boolean | OpenapiSchemaRequestBodyShorthandWithFor<Depth>
    }

export type OpenapiSchemaRequestBodyForOption<
  Serializable extends DreamSerializable | DreamSerializableArray | undefined,
  ForOption extends typeof Dream | undefined = undefined,
> =
  | OpenapiSchemaRequestBodyForDreamClass<ForOption extends typeof Dream ? ForOption : typeof Dream>
  | OpenapiSchemaRequestBodyForBaseDreamClass<Serializable>

export interface OpenapiSchemaRequestBodyForDreamClass<ForOption extends typeof Dream> {
  /**
   * provide an explicit dream class here, and the request body
   * shape will conform to the "Param-safe" attributes of the
   * provided model.
   *
   * ```ts
   * @OpenAPI({
   *   requestBody: { for: Pet }
   * })
   * public create() {
   *   ...
   * }
   * ```
   */
  for: ForOption

  /**
   * Explicitly list which request params to include from the model. If a `for`
   * option is provided, the params will be derived from that model class.
   * Otherwise, they will be derived from the first argument passed to the
   * OpenAPI decorator, provided it is a Dream model.
   *
   * ```ts
   * @OpenAPI({
   *   requestBody: { for: Pet, params: ['species', 'name'] }
   * })
   * public create() {
   *   ...
   * }
   * ```
   *
   * leveraging a base model class would look like this:
   *
   * ```ts
   * @OpenAPI(Pet, {
   *   requestBody: { params: ['species', 'name'] }
   * })
   * public create() {
   *   ...
   * }
   * ```
   */
  params?: (keyof DreamParamSafeAttributes<InstanceType<ForOption>>)[]

  /**
   * @deprecated Use `params` instead. `only` remains as a compatibility alias
   * for apps written before `extractParams` made request params explicit.
   */
  only?: (keyof DreamParamSafeAttributes<InstanceType<ForOption>>)[]

  /**
   * expand the included fields to allow fields that
   * dream does not consider safe by default, like foreign
   * keys to associated models.
   *
   * ```ts
   * @OpenAPI({
   *   requestBody: { for: Pet, including: ['userId'] }
   * })
   * public create() {
   *   ...
   * }
   * ```
   *
   * leveraging a base model class would look like this:
   *
   * ```ts
   * @OpenAPI(Pet, {
   *   requestBody: { including: ['userId'] }
   * })
   * public create() {
   *   ...
   * }
   * ```
   */
  including?: Exclude<
    keyof UpdateableProperties<InstanceType<ForOption>>,
    keyof DreamParamSafeAttributes<InstanceType<ForOption>>
  >[]

  /**
   * expand the included fields to allow additional fields
   * that are unrelated to the model's params.
   *
   * ```ts
   * @OpenAPI({
   *   requestBody: {
   *     for: Pet,
   *     combining: {
   *       otherField: { type: 'boolean' }
   *     }
   *   }
   * })
   * public create() {
   *   ...
   * }
   * ```
   *
   * `combining` values may also be a nested `for:` sentinel — the same
   * shape as the top-level model-driven `requestBody`, just nested. It
   * derives an object schema from another Dream model's param-safe
   * columns and accepts the same `params` / `including` / `required` /
   * `combining` siblings.
   *
   * ```ts
   * @OpenAPI(ActionPlan, {
   *   requestBody: {
   *     including: ['type', 'clientId'],
   *     combining: {
   *       planItems: {
   *         type: 'array',
   *         items: {
   *           for: ActionItem,
   *           required: ['title', 'type'],
   *         },
   *       },
   *     },
   *   },
   * })
   * ```
   *
   * The nested `for:` sentinel is request-only; it is not accepted in
   * `responses` shorthand (use the existing `$serializable` / `$serializer`
   * keys there).
   */
  combining?: OpenapiSchemaRequestPropertiesShorthandWithFor

  /**
   * Specify which fields are required for your openapi
   * request body.
   *
   * ```ts
   * @OpenAPI({
   *   requestBody: { for: Pet, required: ['species'] }
   * })
   * public create() {
   *   ...
   * }
   * ```
   *
   * leveraging a base model class would look like this:
   *
   * ```ts
   * @OpenAPI(Pet, {
   *   requestBody: { required: ['species'] }
   * })
   * public create() {
   *   ...
   * }
   * ```
   */
  required?: (keyof UpdateableProperties<InstanceType<ForOption>>)[]
}

export interface OpenapiSchemaRequestBodyForBaseDreamClass<
  Serializable extends DreamSerializable | DreamSerializableArray | undefined,
  T extends Serializable extends typeof Dream ? Serializable : undefined = Serializable extends typeof Dream
    ? Serializable
    : undefined,
  I extends T extends typeof Dream ? InstanceType<T> : undefined = T extends typeof Dream
    ? InstanceType<T>
    : undefined,
  Only extends I extends Dream ? readonly (keyof DreamParamSafeAttributes<I>)[] : string[] = I extends Dream
    ? readonly (keyof DreamParamSafeAttributes<I>)[]
    : string[],
  Including extends I extends Dream
    ? Exclude<keyof DreamAttributes<I>, keyof DreamParamSafeAttributes<I>>[]
    : string[] = I extends Dream
    ? Exclude<keyof DreamAttributes<I>, keyof DreamParamSafeAttributes<I>>[]
    : string[],
  RequiredFields extends I extends Dream ? readonly (keyof DreamAttributes<I>)[] : string[] = I extends Dream
    ? readonly (keyof DreamAttributes<I>)[]
    : string[],
> {
  for?: never

  /**
   * Explicitly list which request params to include from the model. If a `for`
   * option is provided, the params will be derived from that model class.
   * Otherwise, they will be derived from the first argument passed to the
   * OpenAPI decorator, provided it is a Dream model.
   *
   * ```ts
   * @OpenAPI(Pet, {
   *   requestBody: { params: ['species', 'name'] }
   * })
   * public create() {
   *   ...
   * }
   * ```
   */
  params?: Only

  /**
   * @deprecated Use `params` instead. `only` remains as a compatibility alias
   * for apps written before `extractParams` made request params explicit.
   */
  only?: Only

  /**
   * expand the included fields to allow fields that
   * dream does not consider safe by default, like foreign
   * keys to associated models.
   *
   * ```ts
   * @OpenAPI(Pet, {
   *   requestBody: { including: ['userId'] }
   * })
   * public create() {
   *   ...
   * }
   * ```
   */
  including?: Including

  /**
   * expand the included fields to allow additional fields
   * that are unrelated to the model's params.
   *
   * ```ts
   * @OpenAPI({
   *   requestBody: {
   *     for: Pet,
   *     combining: {
   *       otherField: { type: 'boolean' }
   *     }
   *   }
   * })
   * public create() {
   *   ...
   * }
   * ```
   *
   * `combining` values may also be a nested `for:` sentinel — the same
   * shape as the top-level model-driven `requestBody`, just nested. It
   * derives an object schema from another Dream model's param-safe
   * columns and accepts the same `params` / `including` / `required` /
   * `combining` siblings.
   *
   * ```ts
   * @OpenAPI(ActionPlan, {
   *   requestBody: {
   *     including: ['type', 'clientId'],
   *     combining: {
   *       planItems: {
   *         type: 'array',
   *         items: {
   *           for: ActionItem,
   *           required: ['title', 'type'],
   *         },
   *       },
   *     },
   *   },
   * })
   * ```
   *
   * The nested `for:` sentinel is request-only; it is not accepted in
   * `responses` shorthand (use the existing `$serializable` / `$serializer`
   * keys there).
   */
  combining?: OpenapiSchemaRequestPropertiesShorthandWithFor

  /**
   * Specify which fields are required for your openapi
   * request body.
   *
   * ```ts
   * @OpenAPI(Pet, {
   *   requestBody: { required: ['species'] }
   * })
   * public create() {
   *   ...
   * }
   * ```
   */
  required?: RequiredFields
}

export interface OpenapiHeaderOption {
  required: boolean
  description?: string
  format?: string
  schema?: OpenapiBodySegment
}

export type OpenapiHeaders = Record<string, OpenapiHeaderOption>

export interface OpenapiQueryOption {
  required: boolean
  description?: string
  allowReserved?: boolean
  allowEmptyValue?: boolean
  schema?: OpenapiBodySegment
}

export type OpenapiQueries = Record<string, OpenapiQueryOption>

export interface OpenapiPathParamOption {
  description?: string
}

export type OpenapiPathParams = Record<string, OpenapiPathParamOption>

export interface OpenapiSchema {
  openapi: `${number}.${number}.${number}`
  info: {
    version: string
    title: string
    description: string
  }
  paths: OpenapiEndpointResponse
  servers?: OpenapiServer[]
  security?: OpenapiSecurity
  components: {
    [key: string]: {
      [key: string]: OpenapiSchemaBody | OpenapiContent
    }
  }
}

export interface OpenapiServer {
  url: string
  variables?: Record<string, OpenapiServerVariable>
}

export interface OpenapiServerVariable {
  default?: string
  enum?: string[]
}

export type OpenapiEndpointResponsePath = {
  [method in HttpMethod]: OpenapiMethodBody
} & {
  parameters: OpenapiParameterResponse[]
}

export type OpenapiEndpointResponse = {
  [path: string]: OpenapiEndpointResponsePath
}

export interface OpenapiParameterResponse {
  in: OpenapiHeaderType
  name: string
  required: boolean
  description: string
  schema: OpenapiBodySegment
  allowReserved?: boolean
  allowEmptyValue?: boolean
}

export type OpenapiHeaderType = 'header' | 'body' | 'path' | 'query'

export type OpenapiMethodResponse = {
  [method in HttpMethod]: OpenapiMethodBody
}

export interface OpenapiMethodBody {
  tags?: string[]
  summary?: string
  security?: OpenapiSecurity
  description: string
  requestBody: OpenapiRequestBody
  responses: OpenapiResponses
}

/**
 * The `requestBody` of an operation in the rendered OpenAPI document.
 * `required` is `true` when the body's schema rejects an empty object,
 * since Psychic reads a request sent without a body as `{}`; it is left
 * out otherwise. Every content type the endpoint takes holds the same
 * schema.
 */
export type OpenapiRequestBody = OpenapiContent & {
  // as for a response, the types say JSON is there even where only another
  // content type is declared
  content?: { [FORM_CONTENT_TYPE]?: { schema: OpenapiContentSchema } }
  required?: boolean
}

const JSON_CONTENT_TYPE = 'application/json'
const FORM_CONTENT_TYPE = 'application/x-www-form-urlencoded'
const OPENAPI_REQUEST_BODY_CONTENT_TYPES = [JSON_CONTENT_TYPE, FORM_CONTENT_TYPE] as const

/**
 * A content type a controller action can take a request body in.
 */
export type OpenapiRequestBodyContentType = (typeof OPENAPI_REQUEST_BODY_CONTENT_TYPES)[number]

/**
 * The `contentType` of the `requestBody` option accepted by the
 * `@OpenAPI` decorator: one content type, or a list of them.
 */
export type OpenapiRequestBodyContentTypeOption =
  | OpenapiRequestBodyContentType
  | readonly [OpenapiRequestBodyContentType, ...OpenapiRequestBodyContentType[]]

/**
 * @internal
 *
 * The schema of a rendered request body, which is the same under each of
 * its content types.
 */
export function requestBodySchema(
  requestBody: OpenapiRequestBody | undefined,
): OpenapiContentSchema | undefined {
  return Object.values(requestBody?.content ?? {})[0]?.schema
}

/**
 * @internal
 *
 * Separates `contentType` from the rest of a `requestBody` option, which
 * describes the body's shape and is rendered as if `contentType` were not
 * there. A `requestBody` with nothing else in it describes no shape, like
 * one that is left out.
 */
function splitRequestBodyContentType<RequestBody extends object | null | undefined>(
  requestBody: RequestBody,
): { contentTypes: readonly OpenapiRequestBodyContentType[]; shape: RequestBody | undefined } {
  const { contentType, ...shape } = (requestBody ?? {}) as {
    contentType?: OpenapiRequestBodyContentTypeOption
  }
  if (contentType === undefined) return { contentTypes: [JSON_CONTENT_TYPE], shape: requestBody }

  return {
    contentTypes: [contentType].flat(),
    shape: Object.keys(shape).length ? (shape as RequestBody) : undefined,
  }
}

/**
 * The shape of the `responses` option accepted by the `@OpenAPI`
 * decorator: a map of HTTP status codes to shorthand response
 * declarations (e.g. `{ $serializer: SomeSerializer }`).
 *
 * Annotate a responses object shared across several actions with
 * this type so it is accepted by `@OpenAPI(..., { responses })`:
 *
 * ```ts
 * const conflictResponses: OpenapiResponsesOption = {
 *   409: { $serializer: BookingConflictSerializer },
 * }
 * ```
 *
 * Not to be confused with {@link OpenapiResponses}, which is the
 * shape of the rendered OpenAPI document's responses.
 */
export type OpenapiResponsesOption = Partial<
  Record<
    HttpStatusCode,
    | (OpenapiSchemaBodyShorthand & { description?: string; contentType?: string | string[] })
    | { description?: string; contentType: string | string[] }
    | { description: string }
  >
>

/**
 * The shape of the responses in the rendered OpenAPI document.
 * This is not the input accepted by the `@OpenAPI` decorator's
 * `responses` option; for that, use {@link OpenapiResponsesOption}.
 */
export interface OpenapiResponses {
  summary?: string
  description?: string
  [statusCode: number]: OpenapiContent | OpenapiSchemaExpressionRef | { description: string }
}

export type OpenapiContent = {
  content?: {
    [format in OpenapiFormats]: {
      schema: OpenapiContentSchema
    }
  }
  description?: string
}

export type OpenapiContentSchema =
  | {
      type: OpenapiAllTypes
      properties?: OpenapiSchemaProperties
      required?: string[]
    }
  | OpenapiSchemaObject
  | OpenapiSchemaArray
  | OpenapiSchemaExpressionRef
  | OpenapiSchemaExpressionAnyOf
  | OpenapiSchemaExpressionAllOf
  | OpenapiSchemaExpressionOneOf

// used to establish scopes for oauth2
export type OpenapiSecurity = Record<string, string[]>[]

export interface OpenapiSecuritySchemes {
  [key: string]: OpenapiSecurityScheme
}

export type OpenapiSecurityScheme =
  | OpenapiHttpSecurityScheme
  | OpenapiApiKeySecurityScheme
  | OpenapiOpenidConnectSecurityScheme
  | OpenapiOAuth2SecurityScheme

export interface OpenapiHttpSecurityScheme {
  type: 'http'
  scheme: 'basic' | 'bearer'
  bearerFormat?: string
}

export interface OpenapiApiKeySecurityScheme {
  type: 'apiKey'
  in: 'header' | 'body'
  name: string
}

export interface OpenapiOpenidConnectSecurityScheme {
  type: 'openIdConnect'
  openIdConnectUrl: string
}

export interface OpenapiOAuth2SecurityScheme {
  type: 'oauth2'
  flows: Record<
    OpenapiOauth2Flow,
    {
      authorizationUrl: string
      scopes: Record<string, string>
    }
  >
}

export type OpenapiOauth2Flow = 'authorizationCode' | 'implicit' | 'password' | 'clientCredentials'

/**
 * @internal
 *
 * The success (2xx) statuses among the keys of a responses object,
 * which may also hold non-status keys such as `description`.
 */
function successStatuses(responseKeys: string[]): number[] {
  return responseKeys
    .map(responseKey => parseInt(responseKey))
    .filter(status => status >= 200 && status < 300)
}

function statusDescription(status: HttpStatusCodeNumber | HttpStatusCode) {
  switch (status) {
    case 200:
    case '200':
      return 'Success'

    case 201:
    case '201':
      return 'Created'

    case 202:
    case '202':
      return 'Accepted'

    case 203:
    case '203':
      return 'Non authoritative information'

    case 204:
    case '204':
      return 'Success, no content'

    case 205:
    case '205':
      return 'Reset content'

    case 206:
    case '206':
      return 'Partial content'

    case 301:
    case '301':
      return 'Moved permanently'

    case 302:
    case '302':
      return 'Found'

    case 304:
    case '304':
      return 'Not modified'

    case 400:
    case '400':
      return 'Bad request'

    case 401:
    case '401':
      return 'Unauthorized'

    case 402:
    case '402':
      return 'Payment required'

    case 403:
    case '403':
      return 'Forbidden'

    case 404:
    case '404':
      return 'Not found'

    case 408:
    case '408':
      return 'Request timeout'

    case 409:
    case '409':
      return 'Conflict'

    case 412:
    case '412':
      return 'Precondition failed'

    case 413:
    case '413':
      return 'Payload too large'

    case 415:
    case '415':
      return 'Unsupported media type'

    case 422:
    case '422':
      return 'Unprocessable entity'

    case 423:
    case '423':
      return 'Locked'

    case 424:
    case '424':
      return 'Failed dependency'

    case 426:
    case '426':
      return 'Upgrade required'

    case 428:
    case '428':
      return 'Precondition required'

    case 429:
    case '429':
      return 'Too many requests'

    case 451:
    case '451':
      return 'Unavailable for legal reasons'

    default:
      return `Status ${status}`
  }
}

export function serializersToSchemaObjects(
  controllerClass: typeof PsychicController,
  actionName: string,
  serializers: (DreamModelSerializerType | SimpleObjectSerializerType)[],
  {
    renderOpts,
    openapiName,
    alreadyExtractedDescendantSerializers,
    renderedSchemasOpenapi,
  }: {
    renderOpts: OpenapiRenderOpts
    openapiName: string
    alreadyExtractedDescendantSerializers: Record<string, boolean>
    renderedSchemasOpenapi: Record<string, OpenapiSchemaBodyShorthand>
  },
): void {
  serializers.forEach(serializer => {
    if (!DreamApp.system.isDreamSerializer(serializer))
      throw new NonSerializerDerivedInToSchemaObjects(controllerClass, actionName, serializer)
  })

  serializers = serializers.filter(
    serializer => !renderedSchemasOpenapi[new SerializerOpenapiRenderer(serializer, renderOpts).openapiName],
  )

  if (!serializers.length) return

  let dependentOnSerializers: (DreamModelSerializerType | SimpleObjectSerializerType)[] = []

  serializers.forEach(serializer => {
    const renderer = new SerializerOpenapiRenderer(serializer, renderOpts)
    const results = renderer.renderedOpenapi(alreadyExtractedDescendantSerializers)

    const segmentRendererResults = new OpenapiSegmentExpander(results.openapi, {
      renderOpts,
      target: 'response',
    }).render()
    renderedSchemasOpenapi[renderer.openapiName] = segmentRendererResults.openapi

    dependentOnSerializers = [
      ...dependentOnSerializers,
      ...results.referencedSerializers,
      ...segmentRendererResults.referencedSerializers, // should always be empty
    ]
  })

  serializersToSchemaObjects(
    controllerClass,
    actionName,
    dependentOnSerializers,

    {
      renderOpts,
      openapiName,
      alreadyExtractedDescendantSerializers,
      renderedSchemasOpenapi,
    },
  )
}

export interface ReferencedSerializersAndOpenapiContent {
  referencedSerializers: SerializerArray
  openapi: OpenapiContent
}

interface ReferencedSerializersAndOpenapiRequestBody {
  referencedSerializers: SerializerArray
  openapi: OpenapiRequestBody | undefined
}
