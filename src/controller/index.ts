import { Dream, DreamApp } from '@rvoh/dream'
import { GlobalNameNotSet } from '@rvoh/dream/errors'
import { OpenapiSchemaBody, openapiShorthandPrimitiveTypes } from '@rvoh/dream/openapi'
import {
  DreamModelSerializerType,
  DreamParamSafeAttributes,
  DreamParamSafeColumnNames,
  SerializerRendererOpts,
  StrictInterface,
  ViewModel,
} from '@rvoh/dream/types'
import fastJsonStringify from 'fast-json-stringify'
import Koa from 'koa'
import { debuglog } from 'node:util'
import { ControllerHook } from '../controller/hooks.js'
import ParamValidationError from '../error/controller/ParamValidationError.js'
import RespondWithDataOnNoContentEndpoint from '../error/controller/RespondWithDataOnNoContentEndpoint.js'
import UnrenderedModelInResponse from '../error/controller/UnrenderedModelInResponse.js'
import HttpStatusBadGateway from '../error/http/BadGateway.js'
import HttpStatusBadRequest from '../error/http/BadRequest.js'
import HttpStatusConflict from '../error/http/Conflict.js'
import HttpStatusContentTooLarge from '../error/http/ContentTooLarge.js'
import HttpStatusExpectationFailed from '../error/http/ExpectationFailed.js'
import HttpStatusFailedDependency from '../error/http/FailedDependency.js'
import HttpStatusForbidden from '../error/http/Forbidden.js'
import HttpStatusGatewayTimeout from '../error/http/GatewayTimeout.js'
import HttpStatusGone from '../error/http/Gone.js'
import HttpStatusImATeapot from '../error/http/ImATeapot.js'
import HttpError from '../error/http/index.js'
import HttpStatusInsufficientStorage from '../error/http/InsufficientStorage.js'
import HttpStatusInternalServerError from '../error/http/InternalServerError.js'
import HttpStatusLocked from '../error/http/Locked.js'
import HttpStatusMethodNotAllowed from '../error/http/MethodNotAllowed.js'
import HttpStatusMisdirectedRequest from '../error/http/MisdirectedRequest.js'
import HttpStatusNotAcceptable from '../error/http/NotAcceptable.js'
import HttpStatusNotExtended from '../error/http/NotExtended.js'
import HttpStatusNotFound from '../error/http/NotFound.js'
import HttpStatusNotImplemented from '../error/http/NotImplemented.js'
import HttpStatusPaymentRequired from '../error/http/PaymentRequired.js'
import HttpStatusPreconditionFailed from '../error/http/PreconditionFailed.js'
import HttpStatusPreconditionRequired from '../error/http/PreconditionRequired.js'
import HttpStatusProxyAuthenticationRequired from '../error/http/ProxyAuthenticationRequired.js'
import HttpStatusRequestHeaderFieldsTooLarge from '../error/http/RequestHeaderFieldsTooLarge.js'
import HttpStatusServiceUnavailable from '../error/http/ServiceUnavailable.js'
import HttpStatusCodeMap, { HttpStatusCodeInt, HttpStatusSymbol } from '../error/http/status-codes.js'
import HttpStatusTooManyRequests from '../error/http/TooManyRequests.js'
import HttpStatusUnauthorized from '../error/http/Unauthorized.js'
import HttpStatusUnavailableForLegalReasons from '../error/http/UnavailableForLegalReasons.js'
import HttpStatusUnprocessableContent from '../error/http/UnprocessableContent.js'
import HttpStatusUnsupportedMediaType from '../error/http/UnsupportedMediaType.js'
import EnvInternal from '../helpers/EnvInternal.js'
import { KoaHttpError, setKoaHttpErrorHeaders } from '../helpers/error/errorIsDeliberateHttpError.js'
import { attachHttpErrorWithoutDataAsCause } from '../helpers/error/httpErrorWithoutData.js'
import isObject from '../helpers/isObject.js'
import isSafeRedirectTarget from '../helpers/isSafeRedirectTarget.js'
import toJson from '../helpers/toJson.js'
import OpenapiEndpointRenderer from '../openapi-renderer/endpoint.js'
import OpenapiPayloadValidator from '../openapi-renderer/helpers/OpenapiPayloadValidator.js'
import schemaForFastJsonStringify from '../openapi-renderer/helpers/schemaForFastJsonStringify.js'
import { cacheStringify, getCachedStringify } from '../openapi-renderer/helpers/stringify-cache.js'
import PsychicApp from '../psychic-app/index.js'
import { requestIsForm } from '../server/helpers/requestBodyType.js'
import Params, {
  type ExtractedDreamParamSafeAttributes,
  ExtractParamsOpts,
  ParamsCastOptions,
  ParamsForOpts,
  ValidatedAllowsNull,
  ValidatedReturnType,
} from '../server/params.js'
import Session, { CustomSessionCookieOptions } from '../session/index.js'
import logIfDevelopment from './helpers/logIfDevelopment.js'
import renderDreamOrVewModel from './helpers/renderDreamOrViewModel.js'

type SerializerResult = {
  [key: string]: // eslint-disable-next-line @typescript-eslint/no-explicit-any
  any
}

export type ControllerActionMetadata = Record<
  string,
  {
    serializerKey?: string
  }
>

export type PsychicParamsPrimitive = string | number | boolean | null | undefined | PsychicParamsPrimitive[]

/**
 * The type names `castParam` and `Params.cast` accept: every Dream OpenAPI
 * shorthand (`openapiShorthandPrimitiveTypes`), read from Dream so the two
 * packages share one vocabulary, plus `'json[]'` and `'null[]'`, which only a
 * cast names. `'date-time'` casts as `'datetime'` and `'decimal'` as
 * `'number'`.
 */
export const PsychicParamsPrimitiveLiterals = [...openapiShorthandPrimitiveTypes, 'json[]', 'null[]'] as const
export type PsychicParamsPrimitiveLiteral = (typeof PsychicParamsPrimitiveLiterals)[number]

export interface PsychicParamsDictionary {
  [key: string]: PsychicParamsPrimitive | PsychicParamsDictionary | PsychicParamsDictionary[]
}

class InvalidDotNotationPath extends Error {}

export default class PsychicController {
  /**
   * @internal
   *
   * Used internally as a helpful distinguisher between controllers
   * and non-controllers
   */
  public static get isPsychicController() {
    return true
  }

  /**
   * @internal
   *
   * Certain features (e.g. building OpenAPI specs from Attribute and RendersOne/Many decorators)
   * need static access to things set up by decorators. Stage 3 Decorators change the context that is available
   * at decoration time such that the class of a property being decorated is only avilable during instance instantiation. In order
   * to only apply static values once, on boot, `globallyInitializingDecorators` is set to true on PsychicController,
   * and all controllers are instantiated.
   *
   */
  private static globallyInitializingDecorators: boolean = false

  /**
   * @internal
   *
   * Storage for controller action metadata, set when using the association decorators like:
   *   @OpenAPI
   */
  protected static controllerActionMetadata: ControllerActionMetadata = {}

  /**
   * @internal
   *
   * Used to store controller hooks, which are registered
   * by using the `@BeforeAction` decorator on your controllers
   */
  public static controllerHooks: ControllerHook[] = []

  /**
   * @internal
   *
   * Used to store openapi data, which is registered
   * by using the `@Openapi` decorator on your controller methods
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public static openapi: Record<string, OpenapiEndpointRenderer<any, any>>

  /**
   * @internal
   *
   * Returns the global identifier for this particular controller.
   * When you first initialize your application, the controllers
   * you provide are organized into a map of key-value pairs,
   * where the keys are global identifiers for each controller, and
   * the values are the matching controllers. The key returned here
   * enables a lookup of the controller from the PsychicApp
   * class.
   */
  public static get globalName(): string {
    if (!this._globalName) throw new GlobalNameNotSet(this)
    return this._globalName
  }

  private static setGlobalName(globalName: string) {
    this._globalName = globalName
  }
  private static _globalName: string | undefined

  /**
   * @internal
   *
   * Used for displaying routes when running `pnpm psy routes`
   * cli command
   */
  public static get disaplayName(): string {
    return this.globalName.replace(/^controllers\//, '').replace(/Controller$/, '')
  }

  /**
   * @internal
   *
   * Returns a controller-action string which is used to signify both
   * the controller and the method to be called for a particular route.
   * For the controller "Api/V1/UsersController" and the method "show",
   * the controllerActionPath would return:
   *
   *   "Api/V1/Users#show"
   */
  public static controllerActionPath(methodName: string) {
    return `${this.globalName.replace(/^controllers\//, '').replace(/Controller$/, '')}#${methodName.toString()}`
  }

  public static get openapiNames(): PsychicOpenapiNames<PsychicController> {
    return ['default']
  }

  public static get openapiConfig(): PsychicOpenapiControllerConfig {
    return {}
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public get psychicTypes(): any {
    throw new Error('Must define psychicTypes getter in ApplicationController class within your application')
  }

  /**
   * @internal
   *
   * Used internally as a helpful distinguisher between controllers
   * and non-controllers
   */
  public get isPsychicControllerInstance() {
    return true
  }

  public ctx: Koa.Context
  public session: Session
  public action: string
  public renderOpts: SerializerRendererOpts
  private startTime: number
  private _responseSent: boolean = false

  constructor(
    ctx: Koa.Context,
    {
      action,
    }: {
      action: string
    },
  ) {
    this.startTime = Date.now()
    this.ctx = ctx
    // Koa defaults ctx.status to 404, but Express defaulted res.statusCode to 200.
    // Set 200 here so controller response methods (ok, json, etc.) and OpenAPI
    // response-body validation see the correct default status.
    this.ctx.status = 200
    this.session = new Session(ctx)
    this.action = action

    // TODO: read casing from Dream app config
    this.renderOpts = {
      casing: 'camel',
    }
  }

  /**
   * Gets the HTTP request headers from the Koa ctx object.
   * We recommend using the #header method instead when looking
   * to retreive the value for a specific header, since that method
   * will be safe with regards to case sensitivity.
   *
   * @returns The request headers as a key-value object where header names are lowercase strings
   * and values can be strings, string arrays, or undefined.
   *
   * @example
   * ```ts
   * class MyController extends ApplicationController {
   *   public index() {
   *     const contentType = this.headers['content-type']
   *     const authorization = this.headers.authorization
   *     console.log(this.headers)
   *   }
   * }
   * ```
   */
  public get headers() {
    return this.ctx.request.headers
  }

  /**
   * returns the value for the requested header. This method is case insensitive.
   * If the header requested is not found, a blank string is returned.
   *
   * @param headerName - the name of the header
   * @returns string
   */
  public header(headerName: string) {
    return this.ctx.request.get(headerName)
  }

  /**
   * Gets the combined parameters from the HTTP request. This includes URL parameters,
   * request body, and query string parameters merged together. The merge order is:
   * query params first, then body params, then URL params (with later values overriding earlier ones).
   *
   * Also performs OpenAPI validation on query parameters if an OpenAPI decorator is present.
   *
   * @returns A dictionary containing all request parameters merged together
   *
   * @example
   * ```ts
   * class MyController extends ApplicationController {
   *   public index() {
   *     // Access merged params from URL, body, and query
   *     const userId = this.params.id // from URL params
   *     const filters = this.params.filters // from query or body
   *     console.log(this.params)
   *   }
   * }
   * ```
   */
  public get params(): PsychicParamsDictionary {
    this.validateParams()

    const query = this.getCachedQuery()

    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
    const body = (this.ctx.request as any).body ?? {}
    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
    const routeParams = (this.ctx as any).params ?? {}

    // R-012 defense-in-depth: use a prototype-less object as the merge target
    // so any `__proto__` / `constructor` / `prototype` that arrives as an OWN
    // key via upstream parser misconfig lands here rather than mutating
    // Object.prototype. Node's JSON.parse and qs v6.10+ already protect against
    // the classical prototype-pollution vector; this is belt-and-suspenders.
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    const params: PsychicParamsDictionary = Object.assign(
      Object.create(null) as PsychicParamsDictionary,
      query,
      body,
      routeParams,
    )

    return params
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private get currentOpenapiRenderer(): OpenapiEndpointRenderer<any, any> | undefined {
    return (this.constructor as typeof PsychicController).openapi?.[this.action]
  }

  private getCachedQuery(): object {
    if (this._cachedQuery) return this._cachedQuery

    const openapiEndpointRenderer = this.currentOpenapiRenderer
    const query = this.ctx.request.query

    if (openapiEndpointRenderer) {
      // validateOpenapiQuery will modify the query passed into it to conform
      // to the openapi shape with regards to arrays, since these are notoriously
      // problematic within the query layer
      this.computedOpenapiNames.forEach(openapiName => {
        new OpenapiPayloadValidator(openapiName, openapiEndpointRenderer).validateOpenapiQuery(query)
      })
    }

    this._cachedQuery = query
    return this._cachedQuery
  }
  private _cachedQuery: object

  /**
   * Gets the value of a specific parameter from the merged params object.
   *
   * **Note:** Consider using {@link castParam} instead for type validation and safety.
   * The {@link castParam} method provides runtime validation and proper type casting,
   * while this method only performs unsafe type assertion.
   *
   * @param key - The parameter name to retrieve
   * @returns The value found for the specified parameter, cast to the ReturnType generic.
   *          Returns undefined if the parameter doesn't exist.
   *
   * @example
   * ```ts
   * class MyController extends ApplicationController {
   *   public index() {
   *     // Basic usage (unsafe type assertion)
   *     const id = this.param<string>('id')
   *     const count = this.param<number>('count')
   *
   *     // Preferred: Use castParam for validation
   *     const validatedId = this.castParam('id', 'string')
   *     const validatedCount = this.castParam('count', 'integer')
   *   }
   * }
   * ```
   */
  public param<ReturnType = string>(key: string): ReturnType {
    return this.params[key] as ReturnType
  }

  /**
   * Finds the specified parameter and validates it against the provided type.
   * Supports dot notation for nested object access (e.g., 'user.profile.name').
   * If the param does not match the specified validation arguments, ParamValidationError
   * is raised, which Psychic will catch and convert into a 400 Bad Request response.
   *
   * @param key - The parameter name to retrieve (supports dot notation for nested access)
   * @param expectedType - The expected type or validation rule (primitive type, regex, or OpenAPI schema)
   * @param opts - Optional validation options with the following supported properties:
   *   - `enum`: Array of allowed string values to restrict the parameter to specific choices
   *   - `allowNull`: Boolean indicating whether null values are permitted (default: false)
   * @returns The validated and type-cast parameter value. With `allowNull`, an absent dot-notation
   * intermediate (no `user` for `'user.profile.age'`) returns `undefined` for every expected type,
   * including `'null'` and OpenAPI schemas. For primitive-literal and RegExp expected types, an
   * absent leaf returns `undefined`, except that the `'null'` expected type returns `null` because
   * null is the requested type, and an explicitly `null` leaf returns `null`. OpenAPI-schema leaves
   * remain governed by their schema. A present intermediate that is `null`, an array or any other
   * non-object is always invalid dot notation and raises ParamValidationError, even with `allowNull`.
   * @throws {ParamValidationError} When validation fails (converted to 400 response by Psychic)
   *
   * @example
   * ```ts
   * class MyController extends ApplicationController {
   *   public index() {
   *     // Basic type validation
   *     const id = this.castParam('id', 'bigint')
   *     const nested = this.castParam('user.profile.age', 'integer')
   *
   *     // With enum restriction
   *     const status = this.castParam('status', 'string', {
   *       enum: ['active', 'inactive', 'pending']
   *     })
   *
   *     // Allow null values
   *     const optionalName = this.castParam('name', 'string', {
   *       allowNull: true
   *     })
   *   }
   * }
   * ```
   *
   * You can provide additional restrictions using the options arg:
   *
   * @example
   * ```ts
   * class MyController extends ApplicationController {
   *   public index() {
   *     const type = this.castParam('type', 'string', { enum: ['Type1', 'Type2'], allowNull: true })
   *   }
   * }
   * ```
   *
   * You can provide hard-coded openapi shapes as well:
   *
   * @example
   * ```ts
   * class MyController extends ApplicationController {
   *   public index() {
   *     const type = this.castParam('type', { type: ['string', 'null'], enum: ['Type1', 'Type2', null] })
   *   }
   * }
   * ```
   */
  public castParam<
    const EnumType extends readonly string[],
    OptsType extends StrictInterface<OptsType, ParamsCastOptions<EnumType>>,
    const ExpectedType extends PsychicParamsPrimitiveLiteral | RegExp | OpenapiSchemaBody,
  >(key: string, expectedType: ExpectedType, opts?: OptsType) {
    try {
      return this._castParam(key.split('.'), this.params, expectedType, opts)
    } catch (error) {
      if (error instanceof InvalidDotNotationPath)
        throw new ParamValidationError(key, [`Invalid dot notation in castParam: ${key}`])
      throw error
    }
  }

  private _castParam<
    const EnumType extends readonly string[],
    OptsType extends StrictInterface<OptsType, ParamsCastOptions<EnumType>>,
    ExpectedType extends PsychicParamsPrimitiveLiteral | RegExp | OpenapiSchemaBody,
    ValidatedType extends ValidatedReturnType<ExpectedType, OptsType>,
    AllowNullOrUndefined extends ValidatedAllowsNull<ExpectedType, OptsType>,
    FinalReturnType extends AllowNullOrUndefined extends true
      ? ValidatedType | null | undefined
      : ValidatedType,
  >(
    keys: string[],
    params: PsychicParamsDictionary,
    expectedType: ExpectedType,
    opts?: OptsType,
  ): FinalReturnType {
    const key = keys.shift() as string
    if (!keys.length) return Params.cast(params, key, expectedType, opts)

    const nestedParams = params[key]

    if (nestedParams === undefined) {
      if (opts?.allowNull) return undefined as FinalReturnType
      throw new InvalidDotNotationPath()
    } else if (nestedParams === null || Array.isArray(nestedParams)) {
      throw new InvalidDotNotationPath()
    } else if (typeof nestedParams !== 'object') {
      throw new InvalidDotNotationPath()
    }

    return this._castParam(keys, nestedParams, expectedType, opts)
  }

  /**
   * @deprecated Prefer {@link extractParams} — the explicit-allowlist form
   * keeps the permitted columns visible at the call site. Security-relevant:
   * on models with permission-bearing fields, `paramsFor(Model)` without
   * `only` extracts every column in `paramSafeColumnsOrFallback()` — which
   * may be too broad unless the model declares `paramSafeColumns` explicitly.
   * `extractParams` makes the allowlist visible to reviewers at the call
   * site.
   *
   * Captures and validates parameters for the provided Dream model. Will
   * exclude parameters that are not considered "safe" by default (based on
   * the model's paramSafeColumns). Uses `castParam` for each parameter and
   * will raise an exception if any parameter fails validation.
   *
   * @param dreamClass - The Dream model class to retrieve params for
   * @param opts - Optional configuration object
   * @param opts.only - Restrict the list of allowed params to only these attributes
   * @param opts.including - Include params that would normally be excluded from safe params
   * @param opts.key - Extract params from a nested key in the params object instead of root level
   * @param opts.array - If true, expects and returns an array of param objects read from `opts.key`, which is
   *   then required: the request params are always an object (a top-level JSON array body arrives as numeric
   *   keys), so there is no array to read without a key, and omitting it throws an error naming the mistake.
   *   A missing or null key returns `[]`. Any other value that is not an array of objects (a single object, a
   *   string, an array containing `null` or a primitive) is rejected with a 400 (`ParamValidationErrors`); a
   *   single value is never wrapped into an array.
   * @returns A typed object containing the validated and casted params for this Dream model
   * @throws {ParamValidationError} When any parameter validation fails
   *
   * @example
   * ```ts
   * class MyController extends ApplicationController {
   *   public create() {
   *     const safe = this.extractParams(User, ['email', 'name'])
   *   }
   * }
   * ```
   */
  public paramsFor<
    T extends typeof Dream,
    I extends InstanceType<T>,
    const OnlyArray extends readonly (keyof DreamParamSafeAttributes<I>)[],
    ForOpts extends StrictInterface<ForOpts, ParamsForOpts<OnlyArray>>,
    ParamSafeColumnsOverride extends I['paramSafeColumns' & keyof I] extends never
      ? undefined
      : I['paramSafeColumns' & keyof I] & string[],
    ParamSafeColumns extends ParamSafeColumnsOverride extends string[] | Readonly<string[]>
      ? Extract<
          DreamParamSafeColumnNames<I>,
          ParamSafeColumnsOverride[number] & DreamParamSafeColumnNames<I>
        >[]
      : DreamParamSafeColumnNames<I>[],
    ParamSafeAttrs extends DreamParamSafeAttributes<InstanceType<T>>,
    ReturnPartialType extends ForOpts['only'] extends readonly (keyof DreamParamSafeAttributes<
      InstanceType<T>
    >)[]
      ? ExtractedDreamParamSafeAttributes<ParamSafeAttrs, ForOpts['only'][number] & keyof ParamSafeAttrs>
      : ExtractedDreamParamSafeAttributes<
          ParamSafeAttrs,
          ParamSafeColumns[number & keyof ParamSafeColumns] & string & keyof ParamSafeAttrs
        >,
    ReturnPayload extends ForOpts['array'] extends true ? ReturnPartialType[] : ReturnPartialType,
  >(this: PsychicController, dreamClass: T, opts?: ForOpts): ReturnPayload {
    return Params.for(
      this.paramsSourceFor('paramsFor', opts),
      dreamClass,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      opts as any,
    ) as unknown as ReturnPayload
  }

  /**
   * Captures and validates parameters for the provided Dream model using an
   * explicit, required allowlist. This is the recommended primitive for
   * controllers handling user-editable models — the allowlist is visible at
   * the call site, so reviewers can see exactly which fields are accepted
   * from the request.
   *
   * The `allowed` array is compile-time constrained to
   * `DreamParamSafeColumnNames<InstanceType<T>>`, so protected columns
   * (primary key, timestamps, belongs-to foreign keys, polymorphic type
   * fields, STI `type` column, and any column in `explicitUnsafeParamColumns`)
   * are TypeScript errors. At runtime, the intersection against the model's
   * `paramSafeColumnsOrFallback()` further strips anything a caller bypasses
   * the type system to include.
   *
   * @param dreamClass - The Dream model class to retrieve params for
   * @param allowed - Required. The columns permitted from the request.
   * @param opts - Optional configuration
   * @param opts.key - Extract params from a nested key in the params object instead of root level
   * @param opts.array - If true, expects and returns an array of param objects read from `opts.key`, which is
   *   then required: the request params are always an object (a top-level JSON array body arrives as numeric
   *   keys), so there is no array to read without a key, and omitting it throws an error naming the mistake.
   *   A missing or null key returns `[]`. Any other value that is not an array of objects (a single object, a
   *   string, an array containing `null` or a primitive) is rejected with a 400 (`ParamValidationErrors`); a
   *   single value is never wrapped into an array.
   * @returns A typed object containing the validated and casted params
   * @throws {ParamValidationError} When any parameter validation fails
   *
   * @example
   * ```ts
   * class BalloonsController extends ApplicationController {
   *   public create() {
   *     const params = this.extractParams(Balloon, ['name', 'color'])
   *     const balloon = await Balloon.create(params)
   *   }
   * }
   * ```
   */
  public extractParams<
    T extends typeof Dream,
    I extends InstanceType<T>,
    const AllowedArray extends readonly (keyof DreamParamSafeAttributes<I>)[],
    OptsType extends StrictInterface<OptsType, ExtractParamsOpts>,
    ParamSafeAttrs extends DreamParamSafeAttributes<I>,
    ReturnPartial extends ExtractedDreamParamSafeAttributes<
      ParamSafeAttrs,
      AllowedArray[number] & keyof ParamSafeAttrs
    >,
    ReturnPayload extends OptsType['array'] extends true ? ReturnPartial[] : ReturnPartial,
  >(this: PsychicController, dreamClass: T, allowed: AllowedArray, opts?: OptsType): ReturnPayload {
    const source = this.paramsSourceFor('extractParams', opts)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return Params.extract(source, dreamClass, allowed as any, opts as any) as unknown as ReturnPayload
  }

  /**
   * The value paramsFor and extractParams pass to Params: the params at
   * `opts.key`, or all of the params when no key is given. Without
   * `array: true`, a missing, null or other falsy value at the key is `{}`.
   * With `array: true`, a missing or null value is `[]` (an omitted optional
   * list is an empty list), and any other value is left for Params.for to
   * accept or reject with a 400.
   */
  private paramsSourceFor(
    methodName: 'paramsFor' | 'extractParams',
    opts: { array?: boolean; key?: string } | undefined,
  ): object {
    if (opts?.array && !opts.key)
      throw new Error(
        `${methodName} with \`array: true\` requires a \`key\` naming the request param that holds the array, ` +
          `e.g. { key: 'rooms', array: true }. The request params are always an object (a top-level JSON array ` +
          `body arrives as numeric keys), so without a key there is no array to read.`,
      )

    if (!opts?.key) return this.params

    const value = this.params[opts.key]
    if (opts.array) return (value ?? []) as object
    return (value as object) || {}
  }

  /**
   * Gets a cookie value from the request and casts it to the specified type.
   *
   * @param name - The name of the cookie to retrieve
   * A cookie whose value cannot be decrypted (tampered with, garbage, or
   * encrypted with a key that is neither the current nor the legacy cookie
   * key) is read as absent: `getCookie` returns null, logs nothing, and leaves
   * the cookie in place. An error that points at an app or configuration bug still throws:
   * `DecryptionParseError` (the value decrypted but is not JSON), and a
   * configured current or legacy key of the wrong length when the cookie
   * value is well formed. A malformed value fails before the key is used, so
   * it is read as absent even under such a key. A production app with a
   * wrong-length key fails at boot; in other environments the boot only warns.
   *
   * @returns The cookie value cast to RetType, or null if the cookie doesn't exist or cannot be decrypted
   *
   * @example
   * ```ts
   * class UsersController extends ApplicationController {
   *   public index() {
   *     const theme = this.getCookie<string>('theme')
   *     const userId = this.getCookie<number>('user_id')
   *   }
   * }
   * ```
   */
  public getCookie<RetType>(name: string): RetType | null {
    return (this.session.getCookie(name) ?? null) as RetType | null
  }

  /**
   * Sets a cookie in the response with the specified name, data, and options.
   *
   * The cookie lasts for `opts.maxAge` when it is passed, else until
   * `opts.expires` when it is a valid Date, else for the app's `cookie` `maxAge`
   * (`psy.set('cookie', { maxAge })` in conf/app.ts), or 31 days when the app
   * sets none. When both `maxAge` and `expires` are passed, `maxAge` wins.
   *
   * @param name - The name of the cookie to set
   * @param data - The string data to store in the cookie
   * @param opts - Optional cookie configuration (maxAge, expires, httpOnly, secure, etc.)
   *
   * @example
   * ```ts
   * class UsersController extends ApplicationController {
   *   public setPreferences() {
   *     this.setCookie('theme', 'dark', { maxAge: { days: 365 } })
   *     this.setCookie('lang', 'en', { httpOnly: false })
   *   }
   *
   *   public async acceptInvitation() {
   *     const invitation = await Invitation.findByOrFail({ token: this.castParam('token', 'string') })
   *     // the cookie expires when the invitation does
   *     this.setCookie('invitation', invitation.token, { expires: invitation.expiresAt.toJSDate() })
   *     this.noContent()
   *   }
   * }
   * ```
   */
  public setCookie(name: string, data: string, opts: CustomSessionCookieOptions = {}) {
    return this.session.setCookie(name, data, opts)
  }

  /**
   * Starts a user session by setting the session cookie with the user's information.
   * The session cookie contains the user's primary key and model type.
   *
   * @param user - The Dream model instance representing the authenticated user
   *
   * @example
   * ```ts
   * class AuthController extends ApplicationController {
   *   public login() {
   *     const email = this.castParam('email', 'string')
   *     const password = this.castParam('password', 'string')
   *     const user = User.authenticate(email, password)
   *
   *     if (user) {
   *       this.startSession(user)
   *       this.ok({ message: 'Login successful' })
   *     } else {
   *       this.unauthorized('Invalid credentials')
   *     }
   *   }
   * }
   * ```
   */
  public startSession(user: Dream) {
    return this.setCookie(
      PsychicApp.getOrFail().sessionCookieName,
      JSON.stringify({
        id: (user.primaryKeyValue() as string).toString(),
        modelKey: (user.constructor as typeof Dream).globalName,
      }),
    )
  }

  /**
   * Ends the current user session by clearing the session cookie.
   *
   * @example
   * ```ts
   * class AuthController extends ApplicationController {
   *   public logout() {
   *     this.endSession()
   *     this.ok({ message: 'Logged out successfully' })
   *   }
   * }
   * ```
   */
  public endSession() {
    return this.session.clearCookie(PsychicApp.getOrFail().sessionCookieName)
  }

  private singleObjectJson<T>(data: T, opts: RenderOptions, path: string = ''): T | SerializerResult | null {
    if (!data) return data
    const psychicControllerClass: typeof PsychicController = this.constructor as typeof PsychicController

    const openapiDef = (this.constructor as typeof PsychicController)?.openapi?.[this.action]

    // passthrough data must be passed both into the serializer and render
    // because, if the serializer does accept passthrough data, then passing it in is how
    // it gets into the serializer, but if it does not accept passthrough data, and therefore
    // does not pass it into the call to DreamSerializer/ObjectSerializer,
    // then it would be lost to serializers rendered via rendersOne/Many, and SerializerRenderer
    // handles passing its passthrough data into those
    const passthrough = this.defaultSerializerPassthrough

    if (data instanceof Dream || (data as unknown as ViewModel).serializers) {
      if (!opts.serializerKey && DreamApp.system.isDreamSerializer(openapiDef?.dreamsOrSerializers)) {
        const serializer = openapiDef!.dreamsOrSerializers as DreamModelSerializerType
        return serializer(data, passthrough).render(passthrough, this.renderOpts)
      }

      return renderDreamOrVewModel(
        data as unknown as Dream | ViewModel,
        opts.serializerKey ||
          psychicControllerClass['controllerActionMetadata'][this.action]?.['serializerKey'] ||
          'default',
        passthrough,
        this.renderOpts,
      )
    } else {
      // a serializer builder, or plain data: builders, the data itself or
      // inside plain objects and arrays, are rendered, and a model or view
      // model inside plain objects and arrays is refused
      return this.renderSerializerBuilders(data, path) as T | SerializerResult | null
    }
  }

  /**
   * Serializes data to JSON and sends it as the HTTP response with proper
   * OpenAPI validation. Handles Dream models, serializers, arrays, and paginated results.
   *
   * @param data - The data to serialize and send as JSON
   * @param opts - Optional rendering options for serialization
   *
   * @example
   * ```ts
   * class UsersController extends ApplicationController {
   *   public index() {
   *     const users = User.all()
   *     this.json(users) // Automatically serializes with default serializer
   *   }
   *
   *   public show() {
   *     const user = User.find(this.param('id'))
   *     this.json(user, { serializerKey: 'detailed' })
   *   }
   * }
   * ```
   */
  public json<T>(
    data: T,
    opts: RenderOptions = {},
  ): // eslint-disable-next-line @typescript-eslint/no-explicit-any
  any {
    return this.validateAndRenderJsonResponse(this._json(data, opts))
  }

  private _json<T>(
    data: T,
    opts: RenderOptions = {},
  ): // eslint-disable-next-line @typescript-eslint/no-explicit-any
  any {
    const paginatedResults = (data as { results: unknown[] })?.results

    if (Array.isArray(data)) {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-return
      return data.map((d, index) => this.singleObjectJson(d, opts, `[${index}]`))
      //
    } else if (
      (this.currentOpenapiRenderer?.['paginate'] ||
        this.currentOpenapiRenderer?.['cursorPaginate'] ||
        this.currentOpenapiRenderer?.['scrollPaginate']) &&
      Array.isArray(paginatedResults)
    ) {
      // the envelope's keys other than `results` are plain data, handled as
      // any other plain data is; `results` holds the records to render
      const envelope = this.renderSerializerBuilders({ ...data, results: [] }) as object
      return {
        ...envelope,
        results: paginatedResults.map((result, index) =>
          this.singleObjectJson(result, opts, `results[${index}]`),
        ),
      }
      //
    } else {
      return this.singleObjectJson(data, opts)
    }
  }

  /**
   * @internal
   *
   * Renders every serializer builder in the data (the data itself, or one
   * nested inside plain objects and arrays) with the controller's serializer
   * passthrough and render options, through Dream's
   * `renderSerializerBuilders`. Throws `UnrenderedModelInResponse`, so the
   * response is answered as a server error instead of being sent, when the
   * data is a Dream model or view model, or holds one nested inside plain
   * objects and arrays. A builder's rendered output is not searched: Dream's
   * serializer renderer refuses a model in an attribute's value itself. What
   * a class instance other than a model or view model holds is not looked
   * at. Anything else is returned as is.
   *
   * @param path - where the data sits in the response body, for the error
   */
  private renderSerializerBuilders(data: unknown, path: string = '') {
    const { data: rendered, unrendered } = DreamApp.system.renderSerializerBuilders(
      data,
      this.defaultSerializerPassthrough,
      this.renderOpts,
      path,
    )
    if (unrendered) {
      const controllerClass = this.constructor as typeof PsychicController
      throw new UnrenderedModelInResponse({
        unrendered,
        controllerClass,
        action: this.action,
        declaredSerializerNames: declaredSerializerNames(controllerClass.openapi?.[this.action]),
      })
    }
    return rendered
  }

  /**
   * @internal
   *
   * Sends the data attached to a rescued HttpError (e.g. `this.conflict(MySerializer(obj))`)
   * as JSON. Serializer builders, the data itself or nested inside plain objects and arrays,
   * are rendered the same way success responses render them (with the controller's serializer
   * passthrough and render options). Data that is a Dream model or view model, or holds one
   * nested inside plain objects and arrays, is not sent: `UnrenderedModelInResponse` is
   * thrown, and the request is answered as a server error. Anything else is sent as is, JSON-encoded, including a string, `0`, `false` and `''`.
   * On an endpoint with `fastJsonStringify`, an object or array (a rendered serializer
   * included) is serialized through the response schema the endpoint documents for the
   * status, when it documents one; a string, number or boolean is JSON-encoded without that
   * schema, so `this.conflict(false)` sends `false` whatever the schema describes.
   * The router calls this only for data other than `undefined` and `null` (see
   * `httpErrorHasBody`); an error without data is sent with an empty body.
   *
   * The error thrown when the data is refused, or a serializer in it throws
   * while rendering, carries a copy of the HttpError, without its data, as its
   * `cause` (see `attachHttpErrorWithoutDataAsCause`), so the log and the
   * server:error hooks show which error helper was called and where, but not
   * the data.
   */
  private koaSendHttpErrorJson(httpError: HttpError) {
    let body: unknown
    try {
      body = this.renderSerializerBuilders(httpError.data)
    } catch (renderError) {
      attachHttpErrorWithoutDataAsCause(renderError, httpError)
      throw renderError
    }
    const statusCode = httpError.status
    // a string, number or boolean skips fast-json-stringify: through a schema
    // that describes an object, it sends one as `{}`, or throws when the
    // schema has a required property, turning the deliberate error into a 500
    const skipFastJsonStringify =
      typeof body === 'string' || typeof body === 'number' || typeof body === 'boolean'
    this.koaSendJson(body, statusCode, { fastJsonStringify: !skipFastJsonStringify })
  }

  /**
   * Runs the data through openapi response validation, and then renders
   * the data if no errors were found.
   *
   * @param data - the data to validate and render
   */
  private validateAndRenderJsonResponse(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    data: any,
  ) {
    this.validateOpenapiResponseBody(data)
    this.koaSendJson(data)
  }

  /**
   * @param opts.fastJsonStringify - `false` serializes with `JSON.stringify`
   * even on an endpoint with `fastJsonStringify`. By default, the endpoint's
   * `fastJsonStringify` option decides.
   */
  private koaSendJson(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    data: any,
    statusCode: number = this.ctx.status || 200,
    { fastJsonStringify = true }: { fastJsonStringify?: boolean } = {},
  ) {
    // In Express, calling res.json() after a response was already sent was a no-op.
    // In Koa, ctx.body/ctx.status are plain assignments, so the last write wins.
    // Guard here to preserve Express-like semantics for user code that falls through
    // after sending a response (e.g. this.noContent() without a return).
    if (this._responseSent) return

    this.ctx.status = statusCode

    const stringifyFn =
      fastJsonStringify && this.currentOpenapiRenderer?.['fastJsonStringify']
        ? this.getFastJsonStringifyFunction(statusCode)
        : undefined

    if (stringifyFn) {
      this.ctx.type = 'application/json'
      this.ctx.body = stringifyFn(data)
    } else {
      this.ctx.type = 'json'
      this.ctx.body = toJson(data)
    }

    this._responseSent = true
    this.logIfDevelopment()
  }

  /**
   * @internal
   *
   * Attempts to retrieve or create a cached fast-json-stringify function
   * for the current endpoint and status code. Returns undefined if no
   * OpenAPI schema exists or if the controller's globalName is not set.
   *
   * @param statusCode - the HTTP status code
   * @returns A stringify function, or undefined if no schema exists
   */
  private getFastJsonStringifyFunction(
    statusCode: number,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ): ((data: any) => string) | undefined {
    const openapiEndpointRenderer = this.currentOpenapiRenderer
    if (!openapiEndpointRenderer) return undefined

    const controllerClass = this.constructor as typeof PsychicController

    // If globalName is not set (e.g., in some unit tests), fall back to toJson()
    if (!controllerClass._globalName) return undefined

    // Try each openapiName until we find a schema
    for (const openapiName of this.computedOpenapiNames) {
      const validator = new OpenapiPayloadValidator(openapiName, openapiEndpointRenderer)
      const schemaWithComponents = validator.getResponseSchemaWithComponents(statusCode)

      if (!schemaWithComponents) continue

      const cacheKey = `${controllerClass.globalName}#${this.action}|${openapiName}|${statusCode}`
      const cachedStringify = getCachedStringify(cacheKey)
      if (cachedStringify) return cachedStringify

      const schema = schemaForFastJsonStringify(schemaWithComponents)
      let stringifyFn: <TDoc extends object = object>(doc: TDoc) => string

      if (debuglog('json').enabled) {
        const result = fastJsonStringify(schema, {
          mode: 'debug',
          ajv: { validateFormats: false },
        })
        PsychicApp.log('fast-json-stringify code:', result.code)
        // eslint-disable-next-line @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-explicit-any
        stringifyFn = fastJsonStringify.restore(result as any)
      } else {
        stringifyFn = fastJsonStringify(schema, { ajv: { validateFormats: false } })
      }

      cacheStringify(cacheKey, stringifyFn)

      return stringifyFn
    }

    return undefined
  }

  private koaSendStatus(statusCode: number) {
    if (this._responseSent) return

    this.ctx.status = statusCode
    this.ctx.body = ''
    this._responseSent = true
    this.logIfDevelopment()
  }

  /**
   * @internal
   *
   * Sends a deliberate 4xx or 501–510 thrown with Koa's `ctx.throw` (see
   * `errorIsDeliberateHttpError`): its status with an empty body, plus any
   * headers passed to `ctx.throw` (e.g. `WWW-Authenticate` or
   * `Retry-After`). The error's message and other properties are never
   * sent, and neither are the headers a caught error wrapped with
   * `ctx.throw(503, caughtError)` carries (see `setKoaHttpErrorHeaders`).
   * The status sent is the error's own: in that wrapped form Koa keeps the
   * caught error's status when it has one (e.g. an upstream 401), not the
   * status passed, and Psychic leaves that as Koa decides (see
   * `errorIsDeliberateKoaHttpError`). Controllers set a deliberate status
   * with Psychic's helpers (e.g. `this.serviceUnavailable()`).
   */
  private koaSendDeliberateKoaHttpError(err: KoaHttpError) {
    if (this._responseSent) return

    setKoaHttpErrorHeaders(this.ctx, err)
    this.koaSendStatus(err.status)
  }

  private koaRedirect(statusCode: number, newLocation: string) {
    if (this._responseSent) return

    const allowedHosts = PsychicApp.getOrFail().redirectAllowedHosts
    if (!isSafeRedirectTarget(newLocation, { allowedHosts })) {
      throw new HttpStatusInternalServerError(
        `[psychic] refused to redirect to unsafe target: ${JSON.stringify(newLocation)}. ` +
          `Only same-origin paths (starting with '/') or absolute URLs whose host is in ` +
          `PsychicApp.set('redirectAllowedHosts', [...]) are permitted.`,
      )
    }

    this.ctx.status = statusCode
    this.ctx.redirect(newLocation)
    this._responseSent = true
    this.logIfDevelopment()
  }

  private logIfDevelopment() {
    if (!EnvInternal.isDevelopment) return
    logIfDevelopment({ ctx: this.ctx, startTime: this.startTime })
  }

  protected defaultSerializerPassthrough: SerializerResult = {}

  /**
   * Sets additional data to be passed through to serializers during rendering.
   * This data is merged with any existing passthrough data and made available
   * to all serializers used in subsequent render operations.
   *
   * Serializers read passthrough data inside callbacks. What a serializer
   * declares must not depend on it: Psychic and Dream build serializers
   * without passthrough data to render OpenAPI and to preload associations,
   * so a declaration toggled by a passthrough value is missing from the
   * schema and, under `fastJsonStringify`, dropped from the response.
   *
   * @param passthrough - Object containing data to pass to serializers
   *
   * @example
   * ```ts
   * class PlacesController extends ApplicationController {
   *   \@OpenAPI(Place)
   *   public async show() {
   *     // available to every serializer this response renders
   *     this.serializerPassthrough({ locale: this.header('accept-language') || 'en-US' })
   *
   *     const place = await Place.findOrFail(this.castParam('id', 'bigint'))
   *     this.respond(place)
   *   }
   * }
   *
   * // read passthrough data inside a callback, never to decide what the serializer declares
   * export const PlaceSerializer = (place: Place, passthrough: { locale: string }) =>
   *   DreamSerializer(Place, place, passthrough).customAttribute(
   *     'title',
   *     () => place.titleIn(passthrough.locale),
   *     { openapi: 'string' },
   *   )
   * ```
   */
  public serializerPassthrough(passthrough: SerializerResult) {
    this.defaultSerializerPassthrough = {
      ...this.defaultSerializerPassthrough,
      ...passthrough,
    }
  }

  /**
   * Sends the data, serialized, with the success status the endpoint's
   * OpenAPI document shows, so the response matches what the `@OpenAPI`
   * decorator documents:
   *
   * - the decorator's `status`, when the document shows it
   * - else 200, when the document shows a 200 (e.g. a decorator with a
   *   model, view model or serializer and no `status`)
   * - else the lowest success status the document shows, e.g. 204 for
   *   `@OpenAPI()` with no model, view model, serializer or `status`, or
   *   201 when the decorator's `responses` declares only a 201
   *
   * The status comes from the endpoint's own decorator, so every OpenAPI
   * document the controller's `openapiNames` puts it in shows it. A 2xx
   * that a document's `defaults.responses` adds to every endpoint is
   * never sent.
   *
   * With no `@OpenAPI` decorator, it sends 200. With no data, it sends
   * `{}`, except on a 204 No Content, which is sent with no body. A 204
   * cannot carry a body, so on an endpoint whose status is 204, passing
   * data (anything but `undefined`, including `null`) throws an error
   * instead of dropping it.
   *
   * @param data - The data to send in the response
   * @param opts - Optional rendering options for serialization
   *
   * @example
   * ```ts
   * class UsersController extends ApplicationController {
   *   \@OpenAPI(User, { many: true })
   *   public index() {
   *     const users = User.all()
   *     this.respond(users) // 200, the status the OpenAPI document shows
   *   }
   *
   *   \@OpenAPI()
   *   public destroy() {
   *     // ...
   *     this.respond() // 204, the status the OpenAPI document shows
   *   }
   * }
   * ```
   */
  public respond<T>(data?: T, opts: RenderOptions = {}) {
    const status = this.currentOpenapiRenderer?.respondStatus() ?? 200

    if (status === 204) {
      // a 204 cannot carry a body, so throw rather than silently drop the data
      if (data !== undefined) {
        throw new RespondWithDataOnNoContentEndpoint(
          this.constructor as typeof PsychicController,
          this.action,
        )
      }

      this.koaSendStatus(204)
      return
    }

    this.ctx.status = status
    this.json(data === undefined ? {} : data, opts)
  }

  /**
   * Sends a response with a specific HTTP status code and optional body data.
   * Accepts both numeric status codes and symbolic names.
   *
   * @param options - Configuration object
   * @param options.status - HTTP status code (number) or status symbol (string)
   * @param options.body - Optional response body data
   *
   * @example
   * ```ts
   * class UsersController extends ApplicationController {
   *   public create() {
   *     const user = User.create(this.paramsFor(User))
   *     this.send({ status: 201, body: user })
   *   }
   *
   *   public customStatus() {
   *     this.send({ status: 'teapot', body: { message: 'I am a teapot' } })
   *   }
   * }
   * ```
   */
  public send({
    status = 200,
    body = undefined,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  }: { status?: HttpStatusSymbol | HttpStatusCodeInt; body?: any } = {}) {
    // enums can also do a reverse-lookup based on values, so if e.g. 200 is passed as status,
    // the lookup of HttpStatusCodeMap[status as HttpStatusSymbol] would return "ok", rather than undefined.
    const realStatus = (
      typeof HttpStatusCodeMap[status as HttpStatusSymbol] === 'string'
        ? HttpStatusCodeMap[HttpStatusCodeMap[status as HttpStatusSymbol]]
        : HttpStatusCodeMap[status as HttpStatusSymbol]
    ) as number

    this.ctx.status = realStatus
    this.json(body)
  }

  /**
   * Redirects the client to a different URL using HTTP 302 Found status.
   *
   * @param path - The URL path to redirect to
   *
   * @example
   * ```ts
   * class MyController extends ApplicationController {
   *   public login() {
   *     // Redirect to dashboard after successful login
   *     this.redirect('/dashboard')
   *   }
   * }
   * ```
   */
  public redirect(path: string) {
    this.koaRedirect(302, path)
  }

  // begin: http status codes

  /**
   * Responds with HTTP 200 OK status and the provided data.
   *
   * @param data - The data to return in the response body
   * @param opts - Optional rendering options for serialization
   *
   * @example
   * ```ts
   * class UsersController extends ApplicationController {
   *   public index() {
   *     const users = User.all()
   *     this.ok(users)
   *   }
   * }
   * ```
   */
  // 200
  public ok<T>(data: T = {} as T, opts: RenderOptions = {}) {
    this.json(data, opts)
  }

  /**
   * Responds with HTTP 201 Created status and the provided data.
   * Typically used when a new resource has been successfully created.
   *
   * @param data - The data to return in the response body (usually the created resource)
   * @param opts - Optional rendering options for serialization
   *
   * @example
   * ```ts
   * class UsersController extends ApplicationController {
   *   public create() {
   *     const user = User.create(this.paramsFor(User))
   *     this.created(user)
   *   }
   * }
   * ```
   */
  // 201
  public created<T>(data: T = {} as T, opts: RenderOptions = {}) {
    this.ctx.status = 201
    this.json(data, opts)
  }

  /**
   * Responds with HTTP 202 Accepted status and the provided data.
   * Indicates that the request has been accepted for processing but processing is not complete.
   *
   * @param data - The data to return in the response body
   * @param opts - Optional rendering options for serialization
   *
   * @example
   * ```ts
   * class JobsController extends ApplicationController {
   *   public create() {
   *     const job = Job.createAsync(this.paramsFor(Job))
   *     this.accepted({ job_id: job.id, status: 'processing' })
   *   }
   * }
   * ```
   */
  // 202
  public accepted<T>(data: T = {} as T, opts: RenderOptions = {}) {
    this.ctx.status = 202
    this.json(data, opts)
  }

  // 203
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public nonAuthoritativeInformation(message: any = undefined) {
    if (message) {
      this.koaSendJson(this.renderSerializerBuilders(message), 203)
    } else {
      this.koaSendStatus(203)
    }
  }

  /**
   * Responds with HTTP 204 No Content status. This indicates that the request
   * was successful but there is no content to return. No response body is sent.
   *
   * @example
   * ```ts
   * class UsersController extends ApplicationController {
   *   public destroy() {
   *     const user = User.find(this.param('id'))
   *     user.destroy()
   *     this.noContent() // Successfully deleted, no content to return
   *   }
   * }
   * ```
   */
  // 204
  public noContent() {
    this.koaSendStatus(204)
  }

  // 205
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public resetContent(message: any = undefined) {
    this.ctx.status = 205
    this.json(message)
  }

  // 208
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public alreadyReported(message: any = undefined) {
    this.ctx.status = 208
    this.json(message)
  }

  // 301
  public movedPermanently(newLocation: string) {
    this.koaRedirect(301, newLocation)
  }

  // 302
  public found(newLocation: string) {
    this.koaRedirect(302, newLocation)
  }

  // 303
  public seeOther(newLocation: string) {
    this.koaRedirect(303, newLocation)
  }

  // 307
  public temporaryRedirect(newLocation: string) {
    this.koaRedirect(307, newLocation)
  }

  // 308
  public permanentRedirect(newLocation: string) {
    this.koaRedirect(308, newLocation)
  }

  /**
   * Throws an HTTP 400 Bad Request error. Use this when the client request
   * is malformed or contains invalid data.
   *
   * @param data - Optional error data to include in the response
   * @throws {HttpStatusBadRequest} Always throws this error
   *
   * @example
   * ```ts
   * class UsersController extends ApplicationController {
   *   public create() {
   *     if (!this.param('email')) {
   *       this.badRequest({ error: 'Email is required' })
   *     }
   *   }
   * }
   * ```
   */
  // 400
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public badRequest(data: any = undefined) {
    throw new HttpStatusBadRequest(data)
  }

  /**
   * Throws an HTTP 401 Unauthorized error. Use this when authentication
   * is required but not provided or invalid.
   *
   * @param message - Optional error message to include in the response
   * @throws {HttpStatusUnauthorized} Always throws this error
   *
   * @example
   * ```ts
   * class UsersController extends ApplicationController {
   *   public show() {
   *     if (!this.currentUser) {
   *       this.unauthorized('Authentication required')
   *     }
   *   }
   * }
   * ```
   */
  // 401
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public unauthorized(message: any = undefined) {
    throw new HttpStatusUnauthorized(message)
  }

  // 402
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public paymentRequired(message: any = undefined) {
    throw new HttpStatusPaymentRequired(message)
  }

  /**
   * Throws an HTTP 403 Forbidden error. Use this when the client is authenticated
   * but does not have permission to access the requested resource.
   *
   * @param message - Optional error message to include in the response
   * @throws {HttpStatusForbidden} Always throws this error
   *
   * @example
   * ```ts
   * class UsersController extends ApplicationController {
   *   public destroy() {
   *     const user = User.find(this.param('id'))
   *     if (!this.currentUser.canDelete(user)) {
   *       this.forbidden('You do not have permission to delete this user')
   *     }
   *   }
   * }
   * ```
   */
  // 403
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public forbidden(message: any = undefined) {
    throw new HttpStatusForbidden(message)
  }

  /**
   * Throws an HTTP 404 Not Found error. Use this when the requested resource
   * does not exist.
   *
   * @param message - Optional error message to include in the response
   * @throws {HttpStatusNotFound} Always throws this error
   *
   * @example
   * ```ts
   * class UsersController extends ApplicationController {
   *   public show() {
   *     const user = User.find(this.param('id'))
   *     if (!user) {
   *       this.notFound('User not found')
   *     }
   *   }
   * }
   * ```
   */
  // 404
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public notFound(message: any = undefined) {
    throw new HttpStatusNotFound(message)
  }

  // 405
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public methodNotAllowed(message: any = undefined) {
    throw new HttpStatusMethodNotAllowed(message)
  }

  // 406
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public notAcceptable(message: any = undefined) {
    throw new HttpStatusNotAcceptable(message)
  }

  // 407
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public proxyAuthenticationRequired(message: any = undefined) {
    throw new HttpStatusProxyAuthenticationRequired(message)
  }

  // 409
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public conflict(message: any = undefined) {
    throw new HttpStatusConflict(message)
  }

  // 410
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public gone(message: any = undefined) {
    throw new HttpStatusGone(message)
  }

  // 412
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public preconditionFailed(message: any = undefined) {
    throw new HttpStatusPreconditionFailed(message)
  }

  // 413
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public contentTooLarge(message: any = undefined) {
    throw new HttpStatusContentTooLarge(message)
  }

  // 415
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public unsupportedMediaType(message: any = undefined) {
    throw new HttpStatusUnsupportedMediaType(message)
  }

  // 417
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public expectationFailed(message: any = undefined) {
    throw new HttpStatusExpectationFailed(message)
  }

  // 418
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public imATeampot(message: any = undefined) {
    throw new HttpStatusImATeapot(message)
  }

  // 421
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public misdirectedRequest(message: any = undefined) {
    throw new HttpStatusMisdirectedRequest(message)
  }

  // 422
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public unprocessableContent(data: any = undefined) {
    throw new HttpStatusUnprocessableContent(data)
  }

  // 423
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public locked(message: any = undefined) {
    throw new HttpStatusLocked(message)
  }

  // 424
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public failedDependency(message: any = undefined) {
    throw new HttpStatusFailedDependency(message)
  }

  // 428
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public preconditionRequired(message: any = undefined) {
    throw new HttpStatusPreconditionRequired(message)
  }

  // 429
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public tooManyRequests(message: any = undefined) {
    throw new HttpStatusTooManyRequests(message)
  }

  // 431
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public requestHeaderFieldsTooLarge(message: any = undefined) {
    throw new HttpStatusRequestHeaderFieldsTooLarge(message)
  }

  // 451
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public unavailableForLegalReasons(message: any = undefined) {
    throw new HttpStatusUnavailableForLegalReasons(message)
  }

  // 500
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public internalServerError(data: any = undefined) {
    throw new HttpStatusInternalServerError(data)
  }

  /**
   * Throws an HTTP 501 Not Implemented error. Use this when the server does not
   * support the functionality required to fulfill the request.
   *
   * A deliberate 5xx is a handled response, not a server error: it is sent
   * with this status (and `message`, if given, as the response body), it is
   * not logged as a server error, and it never reaches `server:error` hooks.
   * To have an error tracker see the underlying failure, report it before
   * calling this. (`internalServerError`, by contrast, is logged and passed
   * to `server:error` hooks.)
   *
   * @param message - Optional error message to include in the response
   * @throws {HttpStatusNotImplemented} Always throws this error
   */
  // 501
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public notImplemented(message: any = undefined) {
    throw new HttpStatusNotImplemented(message)
  }

  /**
   * Throws an HTTP 502 Bad Gateway error. Use this when an upstream server this
   * request depends on returned an invalid response.
   *
   * A deliberate 5xx is a handled response, not a server error: it is sent
   * with this status (and `message`, if given, as the response body), it is
   * not logged as a server error, and it never reaches `server:error` hooks.
   * To have an error tracker see the underlying failure, report it before
   * calling this. (`internalServerError`, by contrast, is logged and passed
   * to `server:error` hooks.)
   *
   * @param message - Optional error message to include in the response
   * @throws {HttpStatusBadGateway} Always throws this error
   */
  // 502
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public badGateway(message: any = undefined) {
    throw new HttpStatusBadGateway(message)
  }

  /**
   * Throws an HTTP 503 Service Unavailable error. Use this when the server cannot
   * handle the request right now, e.g. during maintenance or while a service it
   * depends on is down.
   *
   * A deliberate 5xx is a handled response, not a server error: it is sent
   * with this status (and `message`, if given, as the response body), it is
   * not logged as a server error, and it never reaches `server:error` hooks.
   * To have an error tracker see the underlying failure, report it before
   * calling this. (`internalServerError`, by contrast, is logged and passed
   * to `server:error` hooks.)
   *
   * @param message - Optional error message to include in the response
   * @throws {HttpStatusServiceUnavailable} Always throws this error
   *
   * @example
   * ```ts
   * class PaymentsController extends ApplicationController {
   *   public async create() {
   *     try {
   *       await chargeCard(this.castParam('token', 'string'))
   *     } catch (error) {
   *       reportToErrorTracker(error)
   *       this.serviceUnavailable()
   *     }
   *   }
   * }
   * ```
   */
  // 503
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public serviceUnavailable(message: any = undefined) {
    throw new HttpStatusServiceUnavailable(message)
  }

  /**
   * Throws an HTTP 504 Gateway Timeout error. Use this when an upstream server
   * this request depends on did not respond in time.
   *
   * A deliberate 5xx is a handled response, not a server error: it is sent
   * with this status (and `message`, if given, as the response body), it is
   * not logged as a server error, and it never reaches `server:error` hooks.
   * To have an error tracker see the underlying failure, report it before
   * calling this. (`internalServerError`, by contrast, is logged and passed
   * to `server:error` hooks.)
   *
   * @param message - Optional error message to include in the response
   * @throws {HttpStatusGatewayTimeout} Always throws this error
   */
  // 504
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public gatewayTimeout(message: any = undefined) {
    throw new HttpStatusGatewayTimeout(message)
  }

  /**
   * Throws an HTTP 507 Insufficient Storage error. Use this when the server cannot
   * store what it needs to complete the request.
   *
   * A deliberate 5xx is a handled response, not a server error: it is sent
   * with this status (and `message`, if given, as the response body), it is
   * not logged as a server error, and it never reaches `server:error` hooks.
   * To have an error tracker see the underlying failure, report it before
   * calling this. (`internalServerError`, by contrast, is logged and passed
   * to `server:error` hooks.)
   *
   * @param message - Optional error message to include in the response
   * @throws {HttpStatusInsufficientStorage} Always throws this error
   */
  // 507
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public insufficientStorage(message: any = undefined) {
    throw new HttpStatusInsufficientStorage(message)
  }

  /**
   * Throws an HTTP 510 Not Extended error. Use this when further extensions to the
   * request are required for the server to fulfill it.
   *
   * A deliberate 5xx is a handled response, not a server error: it is sent
   * with this status (and `message`, if given, as the response body), it is
   * not logged as a server error, and it never reaches `server:error` hooks.
   * To have an error tracker see the underlying failure, report it before
   * calling this. (`internalServerError`, by contrast, is logged and passed
   * to `server:error` hooks.)
   *
   * @param message - Optional error message to include in the response
   * @throws {HttpStatusNotExtended} Always throws this error
   */
  // 510
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public notExtended(message: any = undefined) {
    throw new HttpStatusNotExtended(message)
  }
  // end: http status codes

  /**
   * @internal
   *
   * Called by the psychic router when the endpoint for
   * this controller was hit.
   *
   * @param action - the action to use when validating the query params.
   */
  public async runAction() {
    await this.runBeforeActions()

    if (this._responseSent || this.ctx.headerSent) return

    this.validateParams()

    // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any
    await (this as any)[this.action]()
  }

  private paramsValidated: boolean = false
  private validateParams() {
    if (this.paramsValidated) return
    this.paramsValidated = true
    this.validateOpenapiHeadersForAction()
    this.validateOpenapiQueryForAction()
    this.validateOpenapiRequestBodyForAction()
  }

  /**
   * Validates the request body.
   * If an OpenAPI decorator was attached to this endpoint,
   * the computed headers for that decorator will
   * be used to validate this endpoint.
   *
   * @param action - the action to use when validating the query params.
   */
  private validateOpenapiRequestBodyForAction(): void {
    const openapiEndpointRenderer = this.currentOpenapiRenderer
    if (!openapiEndpointRenderer) return

    this.convertDeclaredForm(openapiEndpointRenderer)

    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
    const body = (this.ctx.request as any).body
    this.computedOpenapiNames.forEach(openapiName => {
      new OpenapiPayloadValidator(openapiName, openapiEndpointRenderer).validateOpenapiRequestBody(body)
    })
  }

  /**
   * When the endpoint declares that it takes a form, and was sent one,
   * replaces the request body with a copy whose values are in the types the
   * endpoint declares, so that params holds what the same request would give it
   * as JSON. This does not wait on request validation being active, nor on the
   * controller being in an OpenAPI document. `ctx.request.rawBody` keeps the
   * form as it was sent.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private convertDeclaredForm(openapiEndpointRenderer: OpenapiEndpointRenderer<any, any>): void {
    const validators = OpenapiPayloadValidator.forForm(openapiEndpointRenderer, this.computedOpenapiNames)
    if (!validators.length || !requestIsForm(this.ctx)) return

    const request = this.ctx.request as { body?: unknown }
    if (!isObject(request.body)) return

    request.body = validators.reduce(
      (body, validator) => validator.convertFormBody(body),
      request.body as object,
    )
  }

  /**
   * Validates the request headers.
   * If an OpenAPI decorator was attached to this endpoint,
   * the computed headers for that decorator will
   * be used to validate this endpoint.
   *
   * @param action - the action to use when validating the query params.
   */
  private validateOpenapiHeadersForAction(): void {
    const openapiEndpointRenderer = this.currentOpenapiRenderer
    if (!openapiEndpointRenderer) return

    this.computedOpenapiNames.forEach(openapiName => {
      new OpenapiPayloadValidator(openapiName, openapiEndpointRenderer).validateOpenapiHeaders(
        this.ctx.request.headers,
      )
    })
  }

  /**
   * Validates the request query params.
   * If an OpenAPI decorator was attached to this endpoint,
   * the computed query params for that decorator will
   * be used to validate this endpoint.
   *
   * @param action - the action to use when validating the query params.
   */
  private validateOpenapiQueryForAction(): void {
    const openapiEndpointRenderer = this.currentOpenapiRenderer
    if (!openapiEndpointRenderer) return

    this.computedOpenapiNames.forEach(openapiName => {
      new OpenapiPayloadValidator(openapiName, openapiEndpointRenderer).validateOpenapiQuery(
        this.ctx.request.query,
      )
    })
  }

  /**
   * Validates the data in the context of a response body.
   * If an OpenAPI decorator was attached to this endpoint,
   * the computed response schema for that decorator will
   * be used to validate this endpoint based on the status code
   * set.
   *
   * @param data - the response body data to render
   */
  private validateOpenapiResponseBody(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    data: any,
  ): void {
    const openapiEndpointRenderer = this.currentOpenapiRenderer
    if (!openapiEndpointRenderer) return

    this.computedOpenapiNames.forEach(openapiName => {
      new OpenapiPayloadValidator(openapiName, openapiEndpointRenderer).validateOpenapiResponseBody(
        data,
        this.ctx.status,
      )
    })
  }

  /**
   * @internal
   *
   * @returns the openapiNames set on the constructor, or else ['default']
   */
  private get computedOpenapiNames(): string[] {
    return ((this.constructor as typeof PsychicController).openapiNames as string[]) || ['default']
  }

  /**
   * @internal
   *
   * Runs the before actions for a particular action on a controller
   */
  public async runBeforeActions() {
    const beforeActions = (this.constructor as typeof PsychicController).controllerHooks.filter(hook =>
      hook.shouldFireForAction(this.action),
    )

    for (const hook of beforeActions) {
      if (this._responseSent || this.ctx.headerSent) return

      if (hook.isStatic) {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
        await (this.constructor as any)[hook.methodName]()
      } else {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
        await (this as any)[hook.methodName]()
      }
    }
  }
}

/**
 * @internal
 *
 * The names of the serializers an endpoint's `@OpenAPI` decorator names as
 * its first argument (one, or each in an array), for an error message. A
 * model or view model class named there is not a serializer and is left out.
 */
function declaredSerializerNames(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  openapiEndpointRenderer: OpenapiEndpointRenderer<any, any> | undefined,
): string[] {
  const declared: unknown = openapiEndpointRenderer?.dreamsOrSerializers
  if (!declared) return []

  return (Array.isArray(declared) ? declared : [declared])
    .filter(candidate => DreamApp.system.isDreamSerializer(candidate))
    .map(serializer => {
      // Dream sets a serializer's globalName when the app loads its serializers
      const { globalName, name } = serializer as { globalName?: string; name: string }
      return globalName ?? name
    })
}

// Since Dream explicitly types the return type of
// the serializers getter as, e.g., DreamSerializers<User>,
// in order to enforce valid serializer global names as the
// values of the serializers object, we can't make the
// serializers object into a const and therefore can't
// leverage the key values to enforce a valid serializerKey
export type RenderOptions = { serializerKey?: string }

export type PsychicOpenapiControllerConfig = {
  omitDefaultHeaders?: boolean
  omitDefaultResponses?: boolean
  tags?: string[]
}

export type PsychicOpenapiNames<
  T extends PsychicController,
  PsyTypes extends T['psychicTypes'] = T['psychicTypes'],
  OpenapiNames extends PsyTypes['openapiNames'] = PsyTypes['openapiNames'],
  OpenapiName extends OpenapiNames[number] = OpenapiNames[number],
> = OpenapiName[]
