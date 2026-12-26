import cors from '@koa/cors'
import { DreamApp } from '@rvoh/dream'
import { OpenapiSchemaBody } from '@rvoh/dream/openapi'
import { DreamAppAllowedPackageManagersEnum } from '@rvoh/dream/system'
import {
  DreamAppInitOptions,
  DreamLogLevel,
  DreamLogger,
  EncryptAlgorithm,
  EncryptOptions,
} from '@rvoh/dream/types'
import { bodyParser } from '@koa/bodyparser'
import { Encrypt } from '@rvoh/dream/utils'
import { Command } from 'commander'
import Koa from 'koa'
import * as http from 'node:http'
import * as https from 'node:https'
import PackageManager from '../cli/helpers/PackageManager.js'
import PsychicAppInitMissingApiRoot from '../error/psychic-app/init-missing-api-root.js'
import PsychicAppInitMissingCallToLoadControllers from '../error/psychic-app/init-missing-call-to-load-controllers.js'
import PsychicAppInitMissingRoutesCallback from '../error/psychic-app/init-missing-routes-callback.js'
import PsychicAppInvalidOriginCheck from '../error/psychic-app/invalid-origin-check.js'
import PsychicAppInvalidRefuseUndeclaredForms from '../error/psychic-app/invalid-refuse-undeclared-forms.js'
import cookieMaxAgeFromCookieOpts from '../helpers/cookieMaxAgeFromCookieOpts.js'
import EnvInternal from '../helpers/EnvInternal.js'
import pascalizeFileName from '../helpers/pascalizeFileName.js'
import OpenapiAppRenderer from '../openapi-renderer/app.js'
import { OpenapiValidateTarget } from '../openapi-renderer/defaults.js'
import {
  OpenapiContent,
  OpenapiHeaders,
  OpenapiResponses,
  OpenapiSecurity,
  OpenapiSecuritySchemes,
  OpenapiServer,
  OpenapiValidateOption,
  serializersToSchemaObjects,
} from '../openapi-renderer/endpoint.js'
import legacyImplicitRequestBodyParamsConfig from '../openapi-renderer/helpers/legacyImplicitRequestBodyParamsConfig.js'
import OpenapiPayloadValidator from '../openapi-renderer/helpers/OpenapiPayloadValidator.js'
import openapiRoute from '../openapi-renderer/helpers/openapiRoute.js'
import suppressResponseEnumsConfig from '../openapi-renderer/helpers/suppressResponseEnumsConfig.js'
import SerializerOpenapiRenderer from '../openapi-renderer/SerializerOpenapiRenderer.js'
import PsychicRouter from '../router/index.js'
import { ControllerActionRouteConfig, RouteConfig } from '../router/route-manager.js'
import { HttpMethods } from '../router/types.js'
import { createPsychicHttpInstance } from '../server/helpers/startPsychicServer.js'
import PsychicServer from '../server/index.js'
import { cachePsychicApp, getCachedPsychicAppOrFail } from './cache.js'
import importControllers, { getControllersOrFail } from './helpers/import/importControllers.js'
import importInitializers, { getInitializersOrBlank } from './helpers/import/importInitializers.js'
import importServices, { getServicesOrFail } from './helpers/import/importServices.js'
import lookupClassByGlobalName from './helpers/lookupClassByGlobalName.js'
import { cacheOpenapiDoc, getCachedOpenapiDocOrFail, ignoreOpenapiDoc } from './openapi-cache.js'
import { PsychicAppInitializerCb, PsychicHookEventType, PsychicUseEventType } from './types.js'

/**
 * Options passed through to `@koa/bodyparser`. The package does not export its
 * options type by name, so we derive it from the middleware's call signature.
 */
export type BodyParserOptions = NonNullable<Parameters<typeof bodyParser>[0]>

export default class PsychicApp {
  /**
   * Called by the initializePsychicApp function, which is built
   * into the boilerplate of a psychic application. It provides a
   * cb, which is the default export of the conf/app.ts file,
   * as well as a dreamCb, which is the default export of the conf/dream.ts
   * file, and provides additional options, which it uses to initialize
   * your psychic application.
   *
   * This function _must_ be called before you are to interact with your
   * psychic application in any way.
   *
   * @param cb - the default export of the conf/app.ts file
   * @param dreamCb - the default export of the conf/dream.ts file
   * @param opts - additional opts
   * @returns a newly-configured psychic application. You do not usually need to capture this, but it is returned if you need it.
   */
  public static async init(
    cb: (app: PsychicApp) => void | Promise<void>,
    dreamCb: (app: DreamApp) => void | Promise<void>,
    opts: PsychicAppInitOptions = {},
  ): Promise<PsychicApp> {
    let psychicApp: PsychicApp

    await DreamApp.init(dreamCb, opts, async dreamApp => {
      psychicApp = new PsychicApp()
      await cb(psychicApp)

      if (!psychicApp.loadedControllers) throw new PsychicAppInitMissingCallToLoadControllers()
      if (!psychicApp.apiRoot) throw new PsychicAppInitMissingApiRoot()
      if (!psychicApp.routesCb) throw new PsychicAppInitMissingRoutesCallback()

      if (psychicApp.encryption?.cookies?.current)
        this.checkEncryptionKey(
          'cookies',
          'current',
          psychicApp.encryption.cookies.current.key,
          psychicApp.encryption.cookies.current.algorithm,
        )

      if (psychicApp.encryption?.cookies?.legacy)
        this.checkEncryptionKey(
          'cookies',
          'legacy',
          psychicApp.encryption.cookies.legacy.key,
          psychicApp.encryption.cookies.legacy.algorithm,
        )

      await psychicApp.inflections?.()

      dreamApp.on('repl:start', context => {
        const psychicApp = PsychicApp.getOrFail()

        for (const globalName of Object.keys(psychicApp.services)) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
          if (!(context as any)[globalName]) {
            // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any
            ;(context as any)[pascalizeFileName(globalName)] = psychicApp.services[globalName]
          }
        }
      })

      for (const initializerCb of Object.values(PsychicApp.getInitializersOrBlank())) {
        await initializerCb(psychicApp)
      }

      for (const plugin of psychicApp.plugins) {
        await plugin(psychicApp)
      }

      dreamApp.set('projectRoot', psychicApp.apiRoot)
      dreamApp.set('logger', psychicApp.logger)
      dreamApp.set('packageManager', psychicApp.packageManager)

      cachePsychicApp(psychicApp)

      if (!opts.bypassDreamIntegrityChecks) {
        // routes _must_ be built before openapi
        // cache can be processed
        await psychicApp.buildRoutesCache()

        psychicApp.validateRequestBodyContentTypesOrFail()

        psychicApp.buildOpenapiCache()

        // reads the components of the documents just built
        psychicApp.validateFormRequestBodiesOrFail()

        // Dream compiles the validator of every shape a model declares (the
        // one Params.for checks a request value with) once this returns, in
        // DreamApp.init, so a shape it cannot compile is refused at boot
      }
    })

    return psychicApp!
  }

  /**
   * @internal
   */
  public static getPsychicHttpInstance(app: Koa, sslCredentials: PsychicSslCredentials | undefined) {
    return createPsychicHttpInstance(app, sslCredentials)
  }

  /**
   * Builds the routes cache if it does not already
   * exist. This is called during PsychicApp.init,
   * so that validation functionality can look to
   * the cached routes, rather than having to build
   * them over and over again from scratch.
   */
  private async buildRoutesCache(): Promise<void> {
    if (this._routesCache) return

    const r = new PsychicRouter(null)
    await this.routesCb(r)
    this._routesCache = r.routes
  }
  private _routesCache: RouteConfig[]

  /**
   * @returns the cached route configurations for your application
   */
  public get routesCache() {
    return this._routesCache
  }

  /**
   * Refuses, at boot, a routed action whose `@OpenAPI` `requestBody` declares
   * a `contentType` Psychic does not take. It reads the routes, not the
   * OpenAPI documents, because the declaration decides what a request may send
   * even when the controller is in no document the app configures.
   */
  private validateRequestBodyContentTypesOrFail(): void {
    this.routesCache.forEach(route => {
      const { controller, action } = route as Partial<ControllerActionRouteConfig>
      if (!controller || !action) return
      controller.openapi?.[action]?.validateRequestBodyContentTypeOrFail()
    })
  }

  /**
   * Refuses, at boot, a routed action that takes a form and whose
   * `requestBody` does not compile, such as one that references a component
   * the app does not declare. Every form sent there is converted with it,
   * whether or not the action validates its request body.
   */
  private validateFormRequestBodiesOrFail(): void {
    this.routesCache.forEach(route => {
      const { controller, action } = route as Partial<ControllerActionRouteConfig>
      const openapiEndpointRenderer = action && controller?.openapi?.[action]
      if (!openapiEndpointRenderer) return
      OpenapiPayloadValidator.forForm(
        openapiEndpointRenderer,
        (controller.openapiNames as readonly string[]) || [],
      ).forEach(validator => validator.formBodyConverterOrFail())
    })
  }

  /**
   * Builds the openapi cache for the application.
   * This is done during PsychicApp.init, so that
   * request validation can look to the openapi cache
   * instead of having to build it from scratch, and so
   * that an invalid declaration is refused at boot.
   * Request bodies are not marked as required here,
   * since the cache does not keep them (see cacheOpenapiDoc).
   */
  private buildOpenapiCache(): void {
    Object.keys(this.openapi).forEach(openapiName => {
      try {
        this.cacheOpenapiDoc(openapiName)
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause)
        throw new Error(
          `Failed to generate the OpenAPI document '${openapiName}' during PsychicApp.init. The error thrown was:
  ${message}`,
          { cause },
        )
      }
    })
  }

  /**
   * @internal
   *
   * When PsychicApp.init is called, a cache is built for each openapiName
   * registered within your app config. For each openapiName, Psychic will
   * read compute and cache the openapi document contents for that openapiName.
   * It does this to enable the validation engine to read component
   * schemas accross the entire document to perform individual endpoint validation.
   *
   * @param openapiName - the openapiName you want to look up the openapi cache for
   */
  private cacheOpenapiDoc(openapiName: string) {
    cacheOpenapiDoc(openapiName, this.routesCache)
  }

  /**
   * indicates to the underlying cache that this openapi file is intentionally
   * being ignored, so that future lookups for the file cache do not raise
   * an exception
   *
   * @param openapiName - the openapiName to ignore
   */
  private ignoreOpenapiDoc(openapiName: string) {
    ignoreOpenapiDoc(openapiName)
  }

  /**
   * Since javascript is inherently vulnerable to circular dependencies,
   * this function provides a workaround by enabling you to dynamically
   * bring in classes that, if imported directly, would result in circular
   * dependency issues.
   *
   * NOTE: You should only use this as a last resort, since it can create quite
   * a headache for you when leaning into your editor to apply renames, etc...
   *
   * @param name - the global name you are trying to look up, i.e. 'User', or 'UserSerializer'.
   *
   * @example
   * ```ts
   * // this pattern is safe from circular imports, since _UserSerializer
   * // is only being used to type something else, which will not result
   * // in the circular dependency issue.
   *
   * import _UserSerializer from '../serializers/UserSerializer.js'
   * const UserSerializer = PsychicApp.lookupClassByGlobalName('UserSerializer') as _UserSerializer
   * ```
   */
  public static lookupClassByGlobalName(name: string) {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-return
    return lookupClassByGlobalName(name)
  }

  /**
   * @internal
   *
   * Framework internals that sibling `@rvoh/psychic-*` packages (such as
   * `@rvoh/psychic-studio`) are built on. Exposed here, rather than as package
   * exports, so that they do not become part of the public API. Not for
   * application use; anything here may change without notice.
   */
  public static get system() {
    return {
      PackageManager,
      OpenapiAppRenderer,
      SerializerOpenapiRenderer,
      serializersToSchemaObjects,
      openapiRoute,
      suppressResponseEnumsConfig,
      legacyImplicitRequestBodyParamsConfig,
      HttpMethods,
    }
  }

  /**
   * @internal
   *
   * Returns the argv-form invocation for a `psy` subcommand, ready to pass
   * to `DreamCLI.spawn(command, { args })`. Example: `psyCmd('sync')` →
   * `{ command: 'pnpm', args: ['psy', 'sync'] }` (under pnpm).
   */
  public psyCmd(cmd: string, args: string[] = []) {
    return PackageManager.run('psy', [cmd, ...args])
  }

  /**
   * Throws (in production) or prints a warning (in non-production) if the
   * encryption key is not valid for the provided algorithm.
   *
   * In production, a misconfigured key is a security hazard — the app would
   * appear to boot successfully, then fail at runtime the first time a cookie
   * is encrypted or decrypted, potentially leaving users with mysterious
   * session errors long after the deploy. Fail-closed at boot instead.
   *
   * In development, continue to warn so that onboarding flows (where a
   * placeholder key may briefly be in place while the env is being set up)
   * are not broken by a hard failure.
   *
   * @param encryptionIdentifier - currently must be 'cookies', though this may change in the future
   * @param keyType - whether this is the 'current' or 'legacy' key (named in the error so a misconfigured legacy key is not mistaken for the current one)
   * @param key - the encryption key you want to check
   * @param algorithm - the encryption algorithm you want to check
   */
  private static checkEncryptionKey(
    encryptionIdentifier: 'cookies',
    keyType: 'current' | 'legacy',
    key: string,
    algorithm: EncryptAlgorithm,
  ): void {
    if (Encrypt.validateKey(key, algorithm)) return

    const message = `
Your ${keyType} key value for ${encryptionIdentifier} encryption is invalid.
Try setting it to something valid, like:
  ${Encrypt.generateKey(algorithm)}

(This was done by calling:
  Encrypt.generateKey('${algorithm}')
`

    if (EnvInternal.isProduction) {
      throw new Error(message)
    }

    console.warn(message)
  }

  /**
   * Returns the cached psychic application if it has been set.
   * If it has not been set, an exception is raised.
   * The psychic application can be set by calling PsychicApp.init
   *
   * @returns the psychic application that was established by calling PsychicApp.init
   */
  public static getOrFail(): PsychicApp {
    return getCachedPsychicAppOrFail()
  }

  /**
   * @returns the initializers that were established during PsychicApp.init, or a blank object otherwise if none were registered
   */
  public static getInitializersOrBlank(): Record<string, PsychicAppInitializerCb> {
    return getInitializersOrBlank()
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public static log(...args: any[]) {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    DreamApp.log(...args)
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public static logWithLevel(level: DreamLogLevel, ...args: any[]) {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    DreamApp.logWithLevel(level, ...args)
  }

  private _apiOnly: boolean = false
  public get apiOnly() {
    return this._apiOnly
  }

  private _apiRoot: string
  public get apiRoot() {
    return this._apiRoot
  }

  private _sessionCookieName: string = 'session'
  public get sessionCookieName() {
    return this._sessionCookieName
  }

  private _encryption: PsychicAppEncryptionOptions | undefined
  public get encryption() {
    return this._encryption
  }

  private _appName: string = 'untitled app'
  public get appName() {
    return this._appName
  }

  private _port: number = EnvInternal.integer('PORT', { optional: true }) || 7777
  public get port() {
    return this._port
  }

  private _httpServerOptions: http.ServerOptions | https.ServerOptions = {}
  public get httpServerOptions() {
    return this._httpServerOptions
  }

  private _corsOptions: cors.Options | undefined
  /**
   * Options passed through to `@koa/cors`, from `psy.set('cors', …)`.
   * Returns `undefined` when the app never sets cors; Psychic then does not
   * mount `@koa/cors`, so it adds no CORS headers to responses. Values are
   * spread-merged across calls.
   */
  public get corsOptions(): cors.Options | undefined {
    return this._corsOptions
  }

  private _originCheck: boolean | PsychicOriginCheckOptions = false
  /**
   * Whether Psychic refuses, with a 403, a request that could change state and
   * that a browser sent from an origin the app does not trust, from
   * `psy.set('originCheck', …)`. `false`, the default, checks nothing; the
   * last value set applies.
   *
   * Turn it on in an app that signs people in with cookies. The session
   * cookie's `SameSite=Strict` keeps other sites from sending it, but another
   * host of the same site is not another site: a page on `media.example.com`
   * can post a form to `api.example.com`, and the browser sends the cookie
   * with it. CORS does not stop it either: it decides whether that page may
   * read the answer, not whether the request is made.
   *
   * ```ts
   * psy.set('cors', { credentials: true, origin: 'https://app.example.com' })
   * psy.set('originCheck', true)
   * ```
   *
   * ### What it checks
   *
   * Every request other than GET, HEAD and OPTIONS, whatever cookies it
   * carries, before its body is parsed. A GET that changes state is not
   * protected.
   *
   * ### What it lets through
   *
   * - a request from the app's own host: its `Sec-Fetch-Site` header is
   *   `same-origin` or `none`, or, from a browser that does not send that
   *   header, the host in its `Origin` is the request's own. For such a
   *   browser, a proxy in front of the app must pass the `Host` header on
   *   unchanged, or send `X-Forwarded-Host` to an app with `koaApp.proxy` on.
   *   With `koaApp.proxy` on, the proxy must always set `X-Forwarded-Host`
   *   itself, replacing any value the client sent. If it passes that value on,
   *   or adds to it, a page on another host can name its own host there and be
   *   let through. Psychic cannot tell who wrote the header.
   * - a request from an origin the `cors` setting's `origin` names or, when
   *   it is a function, returns for that request. There is no second list to
   *   keep. An `origin` that is absent or `'*'`, or a function that returns
   *   `'*'`, names no origin, so only the app's own host is let through; a
   *   function that returns whatever `Origin` it is given trusts every site.
   *   CORS headers a gateway or CDN adds are not seen here: set the front
   *   end's origin in `cors` too.
   * - a request with neither header, which is not from a browser: a webhook
   *   from another server, a native app, `curl`.
   * - a request the `exempt` function returns `true` for (see
   *   `PsychicOriginCheckOptions`).
   *
   * ### What it does not cover
   *
   * - middleware mounted before Psychic's own, with
   *   `psy.use('before-middleware', …)` or a `server:init:before-middleware`
   *   hook: it runs before the check. Middleware mounted later, after-routes
   *   mounts included, is covered.
   * - websockets, which have a server of their own: check the origin of the
   *   handshake there.
   *
   * Specs whose requests send no `Origin` or `Sec-Fetch-Site` header, as
   * supertest's do not, pass with the check on or off.
   */
  public get originCheck(): boolean | PsychicOriginCheckOptions {
    return this._originCheck
  }

  private _refuseUndeclaredForms: boolean = false
  /**
   * Whether Psychic answers a form with a 415 when the controller action it is
   * sent to does not declare that it takes one, from
   * `psy.set('refuseUndeclaredForms', …)`. `false`, the default, parses such a
   * form as the `json` setting says, which is into params unless its
   * `enableTypes` leaves forms out.
   *
   * Turn it on in an app whose front end sends JSON. A form is the one kind of
   * body a page on any site can post with its fields in params, without the
   * browser first asking the app (a CORS preflight), so an action that never
   * expects one should not take it.
   *
   * ```ts
   * psy.set('refuseUndeclaredForms', true)
   * ```
   *
   * ### Declaring a form
   *
   * An action that takes a form, such as a webhook, says so in its `@OpenAPI`
   * `requestBody`:
   *
   * ```ts
   * \@OpenAPI({
   *   status: 204,
   *   requestBody: {
   *     contentType: 'application/x-www-form-urlencoded',
   *     type: 'object',
   *     required: ['From'],
   *     properties: { From: 'string', Body: 'string', NumMedia: 'integer' },
   *   },
   * })
   * public create() {
   *   this.castParam('From', 'string')
   * }
   * ```
   *
   * Its fields arrive in params in their declared types, and
   * `this.ctx.request.rawBody` holds the form as it was sent, for checking the
   * webhook's signature. That works, and JSON sent to an action that declares
   * only a form gets a 415, whether this setting is on or off.
   *
   * ### What it refuses
   *
   * A form sent to any controller action that does not declare one, an action
   * with no `@OpenAPI` included, before the form is parsed. The 415's
   * `Accept` header names what the action takes.
   *
   * ### What it does not cover
   *
   * - Koa middleware, mounted or given to a route: it has nowhere to declare a
   *   form. `psy.set('json', { enableTypes: ['json'] })` keeps Psychic from
   *   parsing forms there, and does not keep a declared form from being parsed.
   * - multipart forms and raw text, which Psychic does not parse, so none of
   *   their fields reach params.
   * - a post with an empty body, which reaches an action unless request
   *   validation refuses it.
   *
   * A page on another host can still send all three with the user's cookies, so
   * this does not replace `PsychicApp#originCheck`. A form another site has
   * the user's browser post, such as Sign in with Apple's, needs both its
   * declaration and that check's `exempt`.
   */
  public get refuseUndeclaredForms(): boolean {
    return this._refuseUndeclaredForms
  }

  private _redirectAllowedHosts: readonly string[] = Object.freeze([])
  /**
   * Hostnames allowlisted for absolute-URL redirects issued via
   * controller `redirect()` / `found()` / `movedPermanently()` / etc.
   * Same-origin relative paths are always permitted; absolute URLs are
   * rejected unless their hostname appears here (case-insensitive). The
   * default is an empty allowlist, meaning external redirects fail-closed.
   */
  public get redirectAllowedHosts(): readonly string[] {
    return this._redirectAllowedHosts
  }

  private _jsonOptions: BodyParserOptions | undefined
  /**
   * Options passed through to `@koa/bodyparser`, from `psy.set('json', …)`.
   * Returns `undefined` when the app never sets json; the upstream
   * defaults then apply — notably `jsonLimit: '1mb'` and `formLimit: '56kb'`,
   * which cap request-body size at the framework boundary and defend against
   * unbounded-payload memory DoS even when no edge (WAF / API Gateway)
   * enforces a cap.
   *
   * Configure via `psy.set('json', { jsonLimit: '256kb' })` to tighten.
   * Values are spread-merged, so partial overrides preserve untouched limits.
   *
   * See https://github.com/koajs/bodyparser for the full option list
   * (`jsonLimit`, `formLimit`, `textLimit`, `xmlLimit`, `enableTypes`,
   * `jsonStrict`, `detectJSON`, etc.).
   *
   * A form sent to an action that declares one (the `contentType` of its
   * `@OpenAPI` `requestBody`) is parsed whatever `enableTypes` and
   * `detectJSON` say; the other options, `formLimit` included, apply to it.
   */
  public get jsonOptions(): BodyParserOptions | undefined {
    return this._jsonOptions
  }

  private _cookieOptions: { maxAge: number } | undefined
  /**
   * The app's default cookie options, from `psy.set('cookie', …)`, with
   * `maxAge` in milliseconds. Returns `undefined` when the app never sets
   * cookie; a cookie set through `setCookie` with neither `maxAge` nor
   * `expires` then lasts 31 days.
   */
  public get cookieOptions(): { maxAge: number } | undefined {
    return this._cookieOptions
  }

  private _logger: PsychicLogger = console
  public get logger() {
    return this._logger
  }

  private _sslCredentials: PsychicSslCredentials | undefined = undefined
  public get sslCredentials() {
    return this._sslCredentials
  }

  private _saltRounds: number | undefined = undefined
  public get saltRounds() {
    return this._saltRounds
  }

  private _packageManager: DreamAppAllowedPackageManagersEnum
  public get packageManager() {
    return this._packageManager
  }

  /**
   * The import suffix the CLI generators write (`.js`, `.ts` or `none`).
   * Declared once, in conf/app.ts with `psy.set('importExtension', …)`;
   * Psychic forwards it to the Dream app it owns, and the generators read
   * Dream's value. This getter reads through to Dream, so it reports what the
   * generators use whether the value came from `psy.set`, from
   * `dreamApp.set` or from Dream's default. Psychic holds no value of its own.
   */
  public get importExtension(): GeneratorImportStyle {
    return DreamApp.getOrFail().importExtension
  }

  /**
   * The prefix of the import aliases the CLI generators write (`@` or `#`).
   * Declared once, in conf/app.ts with `psy.set('importAliasPrefix', …)`, and
   * read through to Dream exactly as {@link importExtension} is.
   */
  public get importAliasPrefix(): GeneratorImportAliasPrefix {
    return DreamApp.getOrFail().importAliasPrefix
  }

  // The value Dream held for each generator import setting before this app's
  // first forward of it in this boot: a check input for the conflict error in
  // #forwardGeneratorImportSetting, not a stored setting (the getters above
  // read through). Captured per setting, so a second psy.set of the same
  // setting in one boot compares against the conf/dream.ts value, never
  // against Psychic's own earlier forward.
  private _dreamGeneratorImportValuesBeforeForward: Partial<
    Record<GeneratorImportSetting, GeneratorImportStyle | GeneratorImportAliasPrefix>
  > = {}

  private _routesCb: (r: PsychicRouter) => void | Promise<void>
  public get routesCb() {
    return this._routesCb
  }

  /**
   * @internal
   *
   * Reads back the OpenAPI components that PsychicApp.init rendered from the
   * app's declarations and cached for this openapiName (see cacheOpenapiDoc).
   * Request validation uses them to resolve component schemas. The rest of the
   * document is not cached, and the written openapi file is never read.
   *
   * Throws MustCallPsychicAppInitFirst if nothing was cached for the name,
   * either because init has not built the cache or because the name is not in
   * the app's openapi config.
   *
   * @param openapiName - the openapiName you want to look up the openapi cache for
   * @returns the cached components, or undefined if the document has none or is ignored
   */
  public getOpenapiFileOrFail(openapiName: string) {
    return getCachedOpenapiDocOrFail(openapiName)
  }

  /**
   * @returns the entire openapi config, which includes configurations for each endpoint, indexed by their openapiNames
   */
  public get openapi() {
    return this._openapi
  }
  private _openapi: Record<string, NamedPsychicOpenapiOptions> = {
    default: {
      outputFilepath: 'openapi.json',
      info: {
        title: 'untitled openapi spec',
        version: 'unknown version',
        description: '',
      },
    },
  }

  /**
   * @internal
   *
   * @param openapiName - the openapiName you are looking to check validation for
   * @param target - the target for the validation, either 'requestBody', 'headers', 'query', or 'responseBody'
   * @returns true if the validation for this particular openapiName is active.
   * An explicitly set `all` (true or false) wins over the per-target flag,
   * matching the `@OpenAPI` decorator's `validate` option.
   */
  public openapiValidationIsActive(openapiName: string, target: OpenapiValidateTarget): boolean {
    const validate = this.openapi[openapiName]?.validate
    return validate?.all ?? validate?.[target] ?? false
  }

  private _paths: Required<PsychicPathOptions> = {
    apiRoutes: 'src/conf/routes.ts',
    controllers: 'src/app/controllers',
    services: 'src/app/services',
    controllerSpecs: 'spec/unit/controllers',
  }
  public get paths() {
    return this._paths
  }

  private _inflections?: () => void | Promise<void>
  public get inflections() {
    return this._inflections
  }

  private _specialHooks: PsychicAppSpecialHooks = {
    cliSync: [],
    serverInitBeforeMiddleware: [],
    serverInitAfterMiddleware: [],
    serverInitAfterRoutes: [],
    serverStart: [],
    serverError: [],
    serverShutdown: [],
  }
  public get specialHooks() {
    return this._specialHooks
  }

  private _overrides: PsychicAppOverrides = {
    ['server:start']: null,
  }
  private get overrides() {
    return this._overrides
  }

  private _loadedControllers: boolean = false
  public get loadedControllers() {
    return this._loadedControllers
  }

  private _loadedServices: boolean = false
  public get loadedServices() {
    return this._loadedServices
  }

  private _baseDefaultResponseHeaders: Record<string, string | null> = {
    ['cache-control']: 'max-age=0, private, must-revalidate',
  }
  private _defaultResponseHeaders: Record<string, string | null> = {}
  public get defaultResponseHeaders() {
    return {
      ...this._baseDefaultResponseHeaders,
      ...this._defaultResponseHeaders,
    }
  }

  public get controllers() {
    return getControllersOrFail()
  }

  public get services() {
    return getServicesOrFail()
  }

  private _plugins: ((app: PsychicApp) => void | Promise<void>)[] = []
  public get plugins() {
    return this._plugins
  }

  public async load<RT extends 'controllers' | 'services' | 'initializers'>(
    resourceType: RT,
    resourcePath: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    importCb: (path: string) => Promise<any>,
  ) {
    switch (resourceType) {
      case 'controllers':
        await importControllers(this, resourcePath, importCb)
        this._loadedControllers = true
        break

      case 'services':
        await importServices(resourcePath, importCb)
        this._loadedServices = true
        break

      case 'initializers':
        await importInitializers(resourcePath, importCb)
        break
    }
  }

  private booted = false
  public async boot(force: boolean = false) {
    if (this.booted && !force) return

    // await new IntegrityChecker().check()
    await this.inflections?.()

    this.booted = true
  }

  public use(on: PsychicUseEventType, handler: Koa.Middleware): void
  public use(handler: Koa.Middleware): void
  public use(pathOrOnOrHandler: unknown, maybeHandler?: unknown): void {
    if (maybeHandler) {
      const eventType = pathOrOnOrHandler as PsychicUseEventType
      const handler = maybeHandler as Koa.Middleware
      const wrappedHandler = (server: PsychicServer) => {
        server.koaApp.use(handler)
      }

      switch (eventType) {
        case 'before-middleware':
          this.on('server:init:before-middleware', wrappedHandler)
          break

        case 'after-middleware':
          this.on('server:init:after-middleware', wrappedHandler)
          break

        case 'after-routes':
          this.on('server:init:after-routes', wrappedHandler)
          break
        default:
          throw new Error(`missing required case handler for PsychicApp#use: "${eventType as string}"`)
      }
      return
    } else {
      const wrappedHandler = (server: PsychicServer) => {
        server.koaApp.use(pathOrOnOrHandler as Koa.Middleware)
      }
      this.on('server:init:after-middleware', wrappedHandler)
    }
  }

  public plugin(cb: (app: PsychicApp) => void | Promise<void>) {
    this._plugins.push(cb)
  }

  /**
   * Registers a callback for one of psychic's lifecycle hooks.
   *
   * ### `server:error`
   *
   * Called any time the server encounters an error it isn't sure how to
   * respond to (i.e. a 500). This covers errors thrown from controller
   * actions as well as errors raised outside the router — e.g. in the body
   * parser, cors callbacks, custom `psy.use` middleware, or after-routes
   * mounts — which are captured by an error boundary mounted outermost in
   * the middleware stack. Before the hooks run, psychic logs the error and
   * gives the response a default of 500 with an empty body, whatever status
   * the error carries; the error's data, e.g. an
   * `HttpStatusInternalServerError`'s, is logged but never sent. Hooks are
   * awaited and may reshape the response via `ctx`; if they don't (e.g. a
   * hook that only reports the error to an error tracker), psychic responds
   * with that default. Errors that name their response on purpose render as
   * their status and never reach `server:error` hooks, whether thrown from a
   * controller or from middleware: psychic `HttpError`s other than 500 (e.g.
   * from `this.notFound()` or `this.serviceUnavailable()`), and `ctx.throw`
   * errors with a 4xx or 501–510 status (with the headers passed to
   * `ctx.throw`); so do the body parser's own 4xx errors (e.g. a 400 for
   * malformed JSON). An uncaught error from any other library reaches the
   * hooks and is answered 500, whether it carries no status or a 4xx or 5xx
   * one (e.g. an API client error mirroring an upstream 401).
   *
   * NOTE: psychic answers these errors itself, whether or not any
   * `server:error` hooks are registered, and does not hand them to Koa's
   * default error handler, so Koa's `'error'` event does not fire for them;
   * with no hooks registered, the default is the response. An error thrown
   * by a hook itself is logged in production, and the response is sent as
   * the hooks left it; in development and test the hook's error is re-thrown
   * to Koa so that specs see it.
   */
  public on<T extends PsychicHookEventType>(
    hookEventType: T,
    cb: T extends 'server:error'
      ? (err: Error, ctx: Koa.Context) => void | Promise<void>
      : T extends 'server:init:before-middleware'
        ? (psychicServer: PsychicServer) => void | Promise<void>
        : T extends 'server:init:after-middleware'
          ? (psychicServer: PsychicServer) => void | Promise<void>
          : T extends 'server:start'
            ? (psychicServer: PsychicServer) => void | Promise<void>
            : T extends 'server:shutdown'
              ? (psychicServer: PsychicServer) => void | Promise<void>
              : T extends 'server:init:after-routes'
                ? (psychicServer: PsychicServer) => void | Promise<void>
                : T extends 'cli:start'
                  ? (program: Command) => void | Promise<void>
                  : T extends 'cli:sync'
                    ? // NOTE: this is really any | Promise<any>, but eslint complains about this foolery
                      // eslint-disable-next-line @typescript-eslint/no-explicit-any
                      () => any
                    : (conf: PsychicApp) => void | Promise<void>,
  ) {
    switch (hookEventType) {
      case 'server:error':
        this._specialHooks.serverError.push(cb as (err: Error, ctx: Koa.Context) => void | Promise<void>)
        break

      case 'server:init:before-middleware':
        this._specialHooks.serverInitBeforeMiddleware.push(
          cb as (psychicServer: PsychicServer) => void | Promise<void>,
        )
        break

      case 'server:init:after-middleware':
        this._specialHooks.serverInitAfterMiddleware.push(
          cb as (psychicServer: PsychicServer) => void | Promise<void>,
        )
        break

      case 'server:start':
        this._specialHooks.serverStart.push(cb as (psychicServer: PsychicServer) => void | Promise<void>)
        break

      case 'server:shutdown':
        this._specialHooks.serverShutdown.push(cb as (psychicServer: PsychicServer) => void | Promise<void>)
        break

      case 'server:init:after-routes':
        this._specialHooks.serverInitAfterRoutes.push(cb as (server: PsychicServer) => void | Promise<void>)
        break

      case 'cli:sync':
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        this._specialHooks['cliSync'].push(cb as () => any)
        break
    }
  }

  public set(option: 'openapi', name: string, value: NamedPsychicOpenapiOptions): void
  public set<Opt extends PsychicAppOption>(
    option: Opt,
    value: Opt extends 'appName'
      ? string
      : Opt extends 'apiOnly'
        ? boolean
        : Opt extends 'defaultResponseHeaders'
          ? Record<string, string | null>
          : Opt extends 'httpServerOptions'
            ? http.ServerOptions | https.ServerOptions
            : Opt extends 'encryption'
              ? PsychicAppEncryptionOptions
              : Opt extends 'cors'
                ? cors.Options
                : Opt extends 'cookie'
                  ? CustomCookieOptions
                  : Opt extends 'apiRoot'
                    ? string
                    : Opt extends 'importExtension'
                      ? GeneratorImportStyle
                      : Opt extends 'importAliasPrefix'
                        ? GeneratorImportAliasPrefix
                        : Opt extends 'sessionCookieName'
                          ? string
                          : Opt extends 'json'
                            ? BodyParserOptions
                            : Opt extends 'logger'
                              ? PsychicLogger
                              : Opt extends 'ssl'
                                ? PsychicSslCredentials
                                : Opt extends 'openapi'
                                  ? DefaultPsychicOpenapiOptions
                                  : Opt extends 'paths'
                                    ? PsychicPathOptions
                                    : Opt extends 'port'
                                      ? number
                                      : Opt extends 'saltRounds'
                                        ? number
                                        : Opt extends 'packageManager'
                                          ? DreamAppAllowedPackageManagersEnum
                                          : Opt extends 'inflections'
                                            ? () => void | Promise<void>
                                            : Opt extends 'routes'
                                              ? (r: PsychicRouter) => void | Promise<void>
                                              : Opt extends 'redirectAllowedHosts'
                                                ? readonly string[]
                                                : Opt extends 'originCheck'
                                                  ? boolean | PsychicOriginCheckOptions
                                                  : Opt extends 'refuseUndeclaredForms'
                                                    ? boolean
                                                    : never,
  ): void
  public set<Opt extends PsychicAppOption>(option: Opt, unknown1: unknown, unknown2?: unknown) {
    const value = unknown2 || unknown1

    switch (option) {
      case 'appName':
        this._appName = value as string
        break

      case 'apiOnly':
        this._apiOnly = value as boolean
        break

      case 'httpServerOptions':
        this._httpServerOptions = value as http.ServerOptions | https.ServerOptions
        break

      case 'apiRoot':
        this._apiRoot = value as string
        break

      case 'importExtension':
        this.forwardGeneratorImportSetting('importExtension', value as GeneratorImportStyle)
        break

      case 'importAliasPrefix':
        this.forwardGeneratorImportSetting('importAliasPrefix', value as GeneratorImportAliasPrefix)
        break

      case 'defaultResponseHeaders':
        this._defaultResponseHeaders = Object.keys(value as Record<string, string>).reduce(
          (agg, key) => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
            agg[key.toLowerCase()] = (value as any)[key as keyof typeof value] as string
            return agg
          },
          {} as Record<string, string>,
        ) as Record<string, string | null>
        break

      case 'sessionCookieName':
        this._sessionCookieName = value as string
        break

      case 'encryption':
        this._encryption = value as PsychicAppEncryptionOptions
        break

      case 'cors':
        this._corsOptions = { ...this.corsOptions, ...(value as cors.Options) }
        break

      case 'originCheck':
        this._originCheck = this.validOriginCheckOrFail(value)
        break

      case 'refuseUndeclaredForms':
        // conf/app.ts runs during PsychicApp.init, so a value that got past
        // the types stops the boot
        if (typeof value !== 'boolean') throw new PsychicAppInvalidRefuseUndeclaredForms(value)
        this._refuseUndeclaredForms = value
        break

      case 'redirectAllowedHosts':
        this._redirectAllowedHosts = Object.freeze([...(value as string[])])
        break

      case 'cookie':
        this._cookieOptions = {
          ...this.cookieOptions,
          maxAge: cookieMaxAgeFromCookieOpts((value as CustomCookieOptions).maxAge),
        }
        break

      case 'routes':
        this._routesCb = value as (r: PsychicRouter) => void | Promise<void>
        break

      case 'json':
        this._jsonOptions = { ...this.jsonOptions, ...(value as BodyParserOptions) }
        break

      case 'logger':
        this._logger = value as PsychicLogger
        break

      case 'ssl':
        this._sslCredentials = { ...this.sslCredentials, ...(value as PsychicSslCredentials) }
        break

      case 'port':
        this._port = value as number
        break

      case 'packageManager':
        this._packageManager = value as DreamAppAllowedPackageManagersEnum
        break

      case 'saltRounds':
        this._saltRounds = value as number
        break

      case 'openapi':
        this._openapi = {
          ...this.openapi,
          [unknown2 ? (unknown1 as string) : 'default']: {
            outputFilepath: 'openapi.json',
            ...(value as DefaultPsychicOpenapiOptions | NamedPsychicOpenapiOptions),
          },
        }
        break

      case 'paths':
        this._paths = {
          ...this.paths,
          ...(value as PsychicPathOptions),
        }
        break

      case 'inflections':
        this._inflections = value as () => void | Promise<void>
        break

      default:
        throw new Error(`Unhandled option type passed to PsychicApp#set: ${option}`)
    }
  }

  /**
   * conf/app.ts runs during `PsychicApp.init`, so an `originCheck` that got
   * past the types stops the boot.
   */
  private validOriginCheckOrFail(value: unknown): boolean | PsychicOriginCheckOptions {
    if (typeof value === 'boolean') return value

    if (typeof value !== 'object' || value === null || Array.isArray(value))
      throw new PsychicAppInvalidOriginCheck('it must be true, false or an object with an exempt function')

    const unknownKeys = Object.keys(value).filter(key => key !== 'exempt')
    if (unknownKeys.length)
      throw new PsychicAppInvalidOriginCheck(`it does not take ${unknownKeys.join(', ')}, only exempt`)

    if (typeof (value as Partial<PsychicOriginCheckOptions>).exempt !== 'function')
      throw new PsychicAppInvalidOriginCheck('exempt must be a function')

    return value as PsychicOriginCheckOptions
  }

  /**
   * Forwards a generator import setting (`importExtension`, `importAliasPrefix`)
   * to the Dream app, which the generators read. conf/dream.ts has already run
   * when conf/app.ts calls `psy.set`, so a Dream-side declaration that differs
   * from the one in conf/app.ts is a conflict, and throws rather than being
   * silently overridden: the setting is declared once, in conf/app.ts. A
   * Dream-side value equal to Dream's default cannot be told from no
   * declaration (Dream records no "was set" flag), so that case forwards.
   */
  private forwardGeneratorImportSetting(
    setting: GeneratorImportSetting,
    value: GeneratorImportStyle | GeneratorImportAliasPrefix,
  ) {
    const dreamApp = DreamApp.getOrFail()
    const before = this._dreamGeneratorImportValuesBeforeForward
    const dreamValue = (before[setting] ??= dreamApp[setting])

    if (dreamValue !== DREAM_GENERATOR_IMPORT_DEFAULTS[setting] && dreamValue !== value)
      throw new PsychicAppConflictingDreamSetting(setting, dreamValue, value)

    switch (setting) {
      case 'importExtension':
        dreamApp.set('importExtension', value as GeneratorImportStyle)
        break

      case 'importAliasPrefix':
        dreamApp.set('importAliasPrefix', value as GeneratorImportAliasPrefix)
        break
    }
  }

  public override<Override extends keyof PsychicAppOverrides>(
    override: Override,
    value: PsychicAppOverrides[Override],
  ) {
    switch (override) {
      case 'server:start':
        this.overrides['server:start'] = value
    }
  }
}

export type PsychicAppOption =
  | 'appName'
  | 'apiOnly'
  | 'apiRoot'
  | 'httpServerOptions'
  | 'importExtension'
  | 'importAliasPrefix'
  | 'encryption'
  | 'sessionCookieName'
  | 'cookie'
  | 'cors'
  | 'defaultResponseHeaders'
  | 'inflections'
  | 'json'
  | 'logger'
  | 'openapi'
  | 'originCheck'
  | 'packageManager'
  | 'paths'
  | 'port'
  | 'redirectAllowedHosts'
  | 'refuseUndeclaredForms'
  | 'routes'
  | 'saltRounds'
  | 'ssl'

export interface PsychicAppSpecialHooks {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  cliSync: (() => any)[]
  serverInitBeforeMiddleware: ((server: PsychicServer) => void | Promise<void>)[]
  serverInitAfterMiddleware: ((server: PsychicServer) => void | Promise<void>)[]
  serverInitAfterRoutes: ((server: PsychicServer) => void | Promise<void>)[]
  serverStart: ((server: PsychicServer) => void | Promise<void>)[]
  serverShutdown: ((server: PsychicServer) => void | Promise<void>)[]
  serverError: ((err: Error, ctx: Koa.Context) => void | Promise<void>)[]
}

export interface PsychicAppOverrides {
  // a function which overrides the server's default start mechanisms.
  // by doing so, it must both instantiate its own http.Server instance,
  // start that instance, and then return the http server, after the instance
  // has started.
  ['server:start']:
    | ((
        psychicServer: PsychicServer,
        opts: PsychicServerStartProviderOptions,
      ) => http.Server | Promise<http.Server>)
    | null
}

export interface PsychicServerStartProviderOptions {
  port: number | undefined
}

export interface CustomCookieOptions {
  maxAge?: CustomCookieMaxAgeOptions
}

export interface CustomCookieMaxAgeOptions {
  milliseconds?: number
  seconds?: number
  minutes?: number
  hours?: number
  days?: number
}

export interface PsychicOriginCheckOptions {
  /**
   * Lets a request through that the origin check would refuse. It is for a
   * callback another site has the user's browser post to the app, such as Sign
   * in with Apple's, or a SAML identity provider's:
   *
   * ```ts
   * psy.set('originCheck', {
   *   exempt: ctx => ctx.method === 'POST' && ctx.path === '/auth/apple/callback',
   * })
   * ```
   *
   * An exempt endpoint is open to a post from any site, so it must establish
   * for itself that the sign-in is one the user began (Sign in with Apple's
   * `state` and `nonce`).
   *
   * It is called last, only for a request about to be refused, and before the
   * route is matched and the body parsed, so `ctx` has the method, path and
   * headers but no params or body. Only `true` lets the request through; it
   * cannot be async.
   *
   * Compare the exact method and path, not a prefix, which would also exempt
   * endpoints added under it later. When the route moves, the path here must
   * move with it; until then the callback is answered with a 403.
   *
   * Do not add a sign-in provider to the `cors` origins instead: that would
   * also let its pages read the app's responses. A webhook that another server
   * sends needs no exemption.
   */
  exempt: (ctx: Koa.Context) => boolean
}

export interface PsychicSslCredentials {
  key?: string | undefined
  cert?: string | undefined
  ca?: string[] | undefined
  rejectUnauthorized?: boolean | undefined
}

export interface DefaultPsychicOpenapiOptions extends PsychicOpenapiBaseOptions {
  outputFilepath?: string
}

export interface NamedPsychicOpenapiOptions extends PsychicOpenapiBaseOptions {
  outputFilepath: string
}

interface PsychicOpenapiBaseOptions {
  /**
   * an optional block containing the version, title, and description of your app.
   *
   * ```ts
   * psy.set('openapi', {
   *   info: {
   *     version: '1.0.0',
   *     title: 'my app',
   *     description: 'openapi spec for my app'
   *   }
   * })
   * ```
   */
  info?: PsychicOpenapiInfo

  /**
   * an array of servers that your application is hosted on.
   *
   * ```ts
   * psy.set('openapi', {
   *   servers: [
   *     {
   *       url: 'https://myapp.com',
   *       variables: {
   *         myVar: {
   *           default: 'a',
   *           enum: ['a', 'b', 'c']
   *         }
   *       }
   *     }
   *   ],
   * })
   * ```
   */
  servers?: OpenapiServer[]

  /**
   * When true, all response fields utilizing openapi enums
   * will be converted strictly to strings, with a description
   * that explains the possible enum values instead. This approach
   * tends to be safer when your api is being consumed by
   * mobile applications, since they have strict deserialization
   * rules that will not permit new enum values to flow through,
   * meaning that if you ever decide to add or rename an enum
   * value, it would break that endpoint for users any time that
   * unrecognized enum value is sent. Mobile devs can push a fix
   * to accept the new version, but anyone on an outdated version
   * of the app would continue to experience the issue.
   *
   * ```ts
   * psy.set('openapi', 'mobile', {
   *   outputFilepath: path.join('src', 'openapi', 'mobile.openapi.json'),
   *   suppressResponseEnums: true,
   * })
   * ```
   */
  suppressResponseEnums?: boolean

  /**
   * @deprecated escape hatch — prefer explicit `params`/`only` on each request body.
   *
   * When true, restores the legacy behavior where a model-derived `requestBody`
   * (or nested `$dream`/`for:` segment) given no `params`/`only` implicitly
   * exposes ALL param-safe columns of the model.
   *
   * As of 3.9.0 the default flipped: an absent `params`/`only` now resolves to
   * NO model columns, so that database-level structure is not implicitly leaked
   * into the OpenAPI shape (an attacker could otherwise infer the column set).
   * A top-level model-derived `requestBody` with nothing to contribute is
   * omitted entirely; a nested `$dream`/`for:` segment renders an empty object.
   *
   * Set this to true to keep the pre-3.9.0 implicit-all behavior while you
   * migrate to explicit allowlists.
   *
   * ```ts
   * psy.set('openapi', {
   *   legacyImplicitRequestBodyParams: true,
   * })
   * ```
   */
  legacyImplicitRequestBodyParams?: boolean

  /**
   * When true, psychic will use the `openapi-typescript` package
   * to read this openapi.json file and create typescript interfaces
   * from it, which can then be leveraged throughout your app to
   * cast the values of response bodies. This is especially useful
   * in tests, where you are capturing your response bodies and
   * making assertions on their shape.
   *
   * ```ts
   * psy.set('openapi', {
   *   syncTypes: true,
   * })
   * ```
   *
   * With this done, you can leverage the `OpenapiResponseBody` type
   * utility to read the openapi paths exported from this types file
   * and use it to easily capture the response body payload.
   *
   * ```ts
   * import { openapiPaths } from '../../../src/types/openapi.js'
   *
   * it('succeeds', async () => {
   *   const res = await request.get('/posts', 200)
   *   const body = res.body as OpenapiResponseBody<openapiPaths, '/posts', 'get', 200>
   * })
   * ```
   */
  syncTypes?: boolean

  /**
   * default values for this OpenAPI document: headers and
   * responses added to every endpoint in it, and the document's
   * security schemes, security requirements and extra components.
   * Each OpenAPI document has its own `defaults`; a named one, such
   * as `psy.set('openapi', 'mobile', { ... })`, does not inherit
   * those of the default document.
   *
   * ```ts
   * psy.set('openapi', {
   *   defaults: {
   *     headers: {
   *       locale: {
   *         required: false,
   *         schema: { type: 'string', enum: ['en-US', 'es-ES'] },
   *       },
   *     },
   *     responses: {
   *       429: { $ref: '#/components/responses/TooManyRequests' },
   *     },
   *     components: {
   *       responses: {
   *         TooManyRequests: { description: 'too many requests' },
   *       },
   *     },
   *   },
   * })
   * ```
   */
  defaults?: {
    /**
     * headers added to every endpoint in this OpenAPI document,
     * unless the endpoint passes `omitDefaultHeaders: true` to
     * `@OpenAPI` or its controller's `openapiConfig` sets
     * `omitDefaultHeaders: true`. A header the endpoint declares
     * with the same name replaces the default.
     *
     * Each header needs `required`. Its `description` defaults to
     * the header's name, and its `schema` to `{ type: 'string' }`.
     *
     * ```ts
     * psy.set('openapi', {
     *   defaults: {
     *     headers: {
     *       locale: {
     *         required: false,
     *         description: 'the locale to respond in',
     *         schema: { type: 'string', enum: ['en-US', 'es-ES'] },
     *       },
     *     },
     *   },
     * })
     * ```
     */
    headers?: OpenapiHeaders

    /**
     * responses added to every endpoint in this OpenAPI document,
     * unless the endpoint passes `omitDefaultResponses: true` to
     * `@OpenAPI` or its controller's `openapiConfig` sets
     * `omitDefaultResponses: true`, which drops Psychic's own
     * default responses too.
     *
     * Psychic already adds responses for 400, 401, 403, 404, 409
     * and 500 to every endpoint, each a `$ref` to a response it
     * defines in `components.responses`. 422 is not among them,
     * because Psychic answers validation failures with a 400; an
     * endpoint that sends a 422 itself, e.g. with
     * `this.unprocessableContent(...)`, should declare it in its own
     * `@OpenAPI` `responses`. Set this only to replace one of these
     * defaults or to add another. An entry here replaces Psychic's
     * default for the same status, and a response the endpoint
     * declares for that status replaces both.
     *
     * Each value is a response as it appears in the rendered OpenAPI
     * document (a `$ref`, or a `description` with optional `content`),
     * not the `@OpenAPI` decorator's `responses` shorthand. Define the
     * response a `$ref` points to in `components`.
     *
     * ```ts
     * psy.set('openapi', {
     *   defaults: {
     *     responses: {
     *       429: { $ref: '#/components/responses/TooManyRequests' },
     *       503: { description: 'down for maintenance' },
     *     },
     *     components: {
     *       responses: {
     *         TooManyRequests: { description: 'too many requests' },
     *       },
     *     },
     *   },
     * })
     * ```
     */
    responses?: OpenapiResponses

    /**
     * the security schemes for this OpenAPI document, rendered
     * into its `components.securitySchemes`. To require one, name
     * it in `security`, or in an `@OpenAPI` decorator's `security`
     * for a single endpoint.
     *
     * ```ts
     * psy.set('openapi', {
     *   defaults: {
     *     securitySchemes: {
     *       myHttpAuth: {
     *         type: 'http',
     *         scheme: 'bearer',
     *       },
     *     },
     *   },
     * })
     * ```
     */
    securitySchemes?: OpenapiSecuritySchemes

    /**
     * the security requirements for this OpenAPI document, rendered
     * at its root, where they apply to every endpoint that does not
     * set its own `security` in `@OpenAPI`. This documents
     * authentication; Psychic does not enforce it.
     *
     * It is an array, as in the OpenAPI document. Each entry maps
     * the name of a scheme in `securitySchemes` to the scopes it
     * requires (`[]` for a scheme without scopes, such as bearer
     * auth).
     *
     * ```ts
     * psy.set('openapi', {
     *   defaults: {
     *     securitySchemes: {
     *       myHttpAuth: {
     *         type: 'http',
     *         scheme: 'bearer',
     *       },
     *     },
     *     security: [{ myHttpAuth: [] }],
     *   },
     * })
     * ```
     */
    security?: OpenapiSecurity

    /**
     * extra components for this OpenAPI document, merged into its
     * `components` beside the schemas Psychic renders for your
     * serializers and its own default schemas and responses.
     * Reference one with a `$ref`, e.g.
     * `{ $ref: '#/components/schemas/Chalupa' }`.
     *
     * ```ts
     * psy.set('openapi', {
     *   defaults: {
     *     components: {
     *       schemas: {
     *         Chalupa: {
     *           type: 'object',
     *           properties: {
     *             delicious: { type: 'boolean' },
     *           },
     *         },
     *       },
     *     },
     *   },
     * })
     * ```
     */
    components?: {
      [key: string]: {
        [key: string]: OpenapiSchemaBody | OpenapiContent
      }
    }
  }

  /**
   * an object containing the validation rules for this openapi
   * configuration. Any OpenAPI decorator call on a controller
   * that is tied to this openapi config will result in these
   * validation rules, unless explicitly overridden within the
   * OpenAPI decorator call
   *
   * ```ts
   * psy.set('openapi', {
   *   validate: {
   *     requestBody: true,
   *     responseBody: true,
   *     headers: true,
   *     query: true,
   *   }
   * })
   * ```
   *
   * If one desires all validation to be set, one can also leverage
   * the shorthand `all` property for this, like so:
   *
   * ```ts
   * psy.set('openapi', {
   *   validate: {
   *     all: true,
   *   }
   * })
   * ```
   */
  validate?: OpenapiValidateOption

  /**
   * Enables automatic comparison of OpenAPI specifications between the current
   * working branch and the main/master/head branch.
   *
   * When set to `true`, Psychic will perform a diff check between the OpenAPI spec
   * in the current branch and the one in the main/master/head branch. This is done using the
   * `OpenApiSpecDiff` tool, which analyzes structural and semantic differences
   * between the two specs.
   *
   * This feature is useful for catching unintended changes to your API contract
   * before they are merged, especially breaking changes that could affect downstream
   * consumers or integrations.
   *
   * Typical use cases include CI/CD validation, pull request checks, or local
   * development sanity checks.
   *
   * Example usage:
   * ```ts
   * psy.set('openapi', {
   *   ...
   *   checkDiffs: true,
   *   ...
   * });
   * ```
   *

   */

  checkDiffs?: boolean
}

interface PsychicOpenapiInfo {
  version: string
  title: string
  description: string
}

interface PsychicPathOptions {
  apiRoutes?: string
  services?: string
  controllers?: string
  controllerSpecs?: string
}

export type PsychicLogger = DreamLogger
export type PsychicLogLevel = DreamLogLevel

export type PsychicAppInitOptions = DreamAppInitOptions

export interface PsychicAppEncryptionOptions {
  cookies: SegmentedEncryptionOptions
}
interface SegmentedEncryptionOptions {
  current: EncryptOptions
  legacy?: EncryptOptions
}

// GeneratorImportStyles are used by CLI generators to determine how
// to style import suffixes. When integrating with other apps, this
// suffix style can change, and may need to be configured.
export const GeneratorImportStyles = ['.js', '.ts', 'none'] as const
export type GeneratorImportStyle = (typeof GeneratorImportStyles)[number]

// The alias prefix (`@` or `#`) the CLI generators write. Dream 2.40.0 does not
// export the type, so it is derived from the Dream getter Psychic reads through to.
export type GeneratorImportAliasPrefix = DreamApp['importAliasPrefix']

// The generator import settings an app declares once, in conf/app.ts, which
// Psychic forwards to Dream.
export type GeneratorImportSetting = 'importExtension' | 'importAliasPrefix'

// Dream's defaults for the generator import settings. Dream 2.40.0 keeps them
// private, so they are repeated here for the conflict check in
// PsychicApp#set; they track Dream's, and move with Dream 3's `#` default.
const DREAM_GENERATOR_IMPORT_DEFAULTS: Record<
  GeneratorImportSetting,
  GeneratorImportStyle | GeneratorImportAliasPrefix
> = {
  importExtension: '.js',
  importAliasPrefix: '@',
}

/**
 * Thrown by `psy.set('importExtension', …)` and `psy.set('importAliasPrefix', …)`
 * when conf/dream.ts set the same setting to a different value: the setting is
 * declared once, in conf/app.ts, and Psychic forwards it to Dream.
 */
export class PsychicAppConflictingDreamSetting extends Error {
  constructor(
    private setting: GeneratorImportSetting,
    private dreamValue: string,
    private psychicValue: string,
  ) {
    super()
  }

  public override get message() {
    return `
conf/dream.ts sets ${this.setting} to '${this.dreamValue}', but conf/app.ts sets it to '${this.psychicValue}'.

${this.setting} is declared once, in conf/app.ts, and Psychic forwards it to Dream:

  // conf/app.ts
  export default async (psy: PsychicApp) => {
    psy.set('${this.setting}', '${this.psychicValue}')
  }

Remove the app.set('${this.setting}', '${this.dreamValue}') call from conf/dream.ts.
    `
  }
}
