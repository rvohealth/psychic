import {
  CannotSaveMissingDream,
  DataIncompatibleWithDatabaseField,
  RecordNotFound,
  ValidationError,
} from '@rvoh/dream/errors'
import { camelize } from '@rvoh/dream/utils'
import Koa from 'koa'
import KoaRouter from '@koa/router'
import util, { debuglog } from 'node:util'
import pluralize from 'pluralize-esm'
import PsychicController from '../controller/index.js'
import ParamValidationError from '../error/controller/ParamValidationError.js'
import ParamValidationErrors from '../error/controller/ParamValidationErrors.js'
import HttpError from '../error/http/index.js'
import OpenapiRequestValidationFailure from '../error/openapi/OpenapiRequestValidationFailure.js'
import CannotCommitRoutesWithoutKoaApp from '../error/router/cannot-commit-routes-without-koa-app.js'
import EnvInternal from '../helpers/EnvInternal.js'
import { errorIsDeliberateKoaHttpError } from '../helpers/error/errorIsDeliberateHttpError.js'
import errorIsRescuableHttpError from '../helpers/error/errorIsRescuableHttpError.js'
import { rethrownHookError } from '../helpers/error/errorIsRethrownHookError.js'
import httpErrorHasBody from '../helpers/error/httpErrorHasBody.js'
import PsychicApp from '../psychic-app/index.js'
import {
  applyResourcefulAction,
  convertRouteParams,
  lookupControllerOrFail,
  NamespaceConfig,
  PsychicControllerActions,
  routePath,
} from '../router/helpers.js'
import RouteManager, {
  ControllerActionRouteConfig,
  KoaMiddleware,
  MiddlewareRouteConfig,
} from './route-manager.js'
import {
  HttpMethod,
  ResourceMethods,
  ResourcesMethods,
  ResourcesMethodType,
  ResourcesOptions,
} from './types.js'

const ERROR_LOGGING_DEPTH = 6

export default class PsychicRouter {
  public app: Koa | null
  public currentNamespaces: NamespaceConfig[] = []
  public routeManager: RouteManager = new RouteManager()
  constructor(app: Koa | null) {
    this.app = app
  }

  public get routes() {
    return this.routeManager.routes
  }

  private get currentNamespacePaths() {
    return this.currentNamespaces.map(n => n.namespace)
  }

  private koaRouter: KoaRouter | undefined
  private controllerActionRoutes = new WeakMap<object, ControllerActionRouteConfig>()

  /**
   * @internal
   *
   * The controller action a request is routed to, without running it: that of
   * the first route its method and path match, as in `commit`. Undefined when
   * no route matches, or when the first that does was given Koa middleware.
   */
  public controllerActionRouteFor(ctx: Koa.Context): ControllerActionRouteConfig | undefined {
    const layer = this.koaRouter?.match(ctx.path, ctx.method).pathAndMethod[0]
    return layer && this.controllerActionRoutes.get(layer)
  }

  // this is called after all routes have been processed.
  public commit() {
    const app = this.app
    if (!app) throw new CannotCommitRoutesWithoutKoaApp()

    const router = new KoaRouter()

    this.routes.forEach(route => {
      if ((route as MiddlewareRouteConfig).middleware) {
        const routeConf = route as MiddlewareRouteConfig
        const middlewares = Array.isArray(routeConf.middleware)
          ? routeConf.middleware
          : [routeConf.middleware]
        router[routeConf.httpMethod](routePath(routeConf.path), ...middlewares)
      } else {
        const routeConf = route as ControllerActionRouteConfig
        router[routeConf.httpMethod](routePath(routeConf.path), async (ctx: Koa.Context) => {
          await this.handle(routeConf.controller, routeConf.action, { ctx })
        })
        this.controllerActionRoutes.set(router.stack.at(-1)!, routeConf)
      }
    })

    app.use(router.routes())
    app.use(router.allowedMethods())

    this.koaRouter = router
  }

  get(path: string): void
  get(path: string, middleware: KoaMiddleware | KoaMiddleware[]): void
  get<T extends typeof PsychicController>(
    path: string,
    controller: T,
    action: PsychicControllerActions<T>,
  ): void
  get(path: string, controller?: unknown, action?: unknown) {
    this.crud('get', path, controller as typeof PsychicController, action as string)
  }

  post(path: string): void
  post(path: string, middleware: KoaMiddleware | KoaMiddleware[]): void
  post<T extends typeof PsychicController>(
    path: string,
    controller: T,
    action: PsychicControllerActions<T>,
  ): void
  post<T extends typeof PsychicController>(
    path: string,
    controller?: T,
    action?: PsychicControllerActions<T>,
  ) {
    this.crud('post', path, controller as typeof PsychicController, action as string)
  }

  put(path: string): void
  put(path: string, middleware: KoaMiddleware | KoaMiddleware[]): void
  put<T extends typeof PsychicController>(
    path: string,
    controller: T,
    action: PsychicControllerActions<T>,
  ): void
  put<T extends typeof PsychicController>(
    path: string,
    controller?: T,
    action?: PsychicControllerActions<T>,
  ) {
    this.crud('put', path, controller as typeof PsychicController, action as string)
  }

  patch(path: string): void
  patch(path: string, middleware: KoaMiddleware | KoaMiddleware[]): void
  patch<T extends typeof PsychicController>(
    path: string,
    controller: T,
    action: PsychicControllerActions<T>,
  ): void
  patch<T extends typeof PsychicController>(
    path: string,
    controller?: T,
    action?: PsychicControllerActions<T>,
  ) {
    this.crud('patch', path, controller as typeof PsychicController, action as string)
  }

  delete(path: string): void
  delete(path: string, middleware: KoaMiddleware | KoaMiddleware[]): void
  delete<T extends typeof PsychicController>(
    path: string,
    controller: T,
    action: PsychicControllerActions<T>,
  ): void
  delete<T extends typeof PsychicController>(
    path: string,
    controller?: T,
    action?: PsychicControllerActions<T>,
  ) {
    this.crud('delete', path, controller as typeof PsychicController, action as string)
  }

  options(path: string): void
  options(path: string, middleware: KoaMiddleware | KoaMiddleware[]): void
  options<T extends typeof PsychicController>(
    path: string,
    controller: T,
    action: PsychicControllerActions<T>,
  ): void
  options<T extends typeof PsychicController>(
    path: string,
    controller?: T,
    action?: PsychicControllerActions<T>,
  ) {
    this.crud('options', path, controller as typeof PsychicController, action as string)
  }

  private prefixPathWithNamespaces(str: string) {
    if (!this.currentNamespaces.length) return str
    const prefix = '/' + this.currentNamespacePaths.join('/')
    return str ? `${prefix}/${str}` : prefix
  }

  public crud(httpMethod: HttpMethod, path: string): void
  public crud(httpMethod: HttpMethod, path: string, middleware: KoaMiddleware | KoaMiddleware[]): void
  public crud(
    httpMethod: HttpMethod,
    path: string,
    controller: typeof PsychicController,
    action: string,
  ): void
  public crud(httpMethod: HttpMethod, path: string, controllerOrMiddleware?: unknown, action?: string) {
    this.checkPathForInvalidChars(path)

    const isMiddleware =
      (typeof controllerOrMiddleware === 'function' || Array.isArray(controllerOrMiddleware)) &&
      !(controllerOrMiddleware as typeof PsychicController)?.isPsychicController

    // devs can provide custom Koa middleware which bypasses
    // the normal Controller#action paradigm.
    if (isMiddleware) {
      this.routeManager.addMiddleware({
        httpMethod,
        path: this.prefixPathWithNamespaces(path),
        middleware: controllerOrMiddleware as KoaMiddleware | KoaMiddleware[],
      })
    } else {
      controllerOrMiddleware ||= lookupControllerOrFail(this, { path, httpMethod })
      action ||= path.replace(/^\//, '')
      if (action.match(/\//))
        throw new Error('action cant have a slash in it - action was inferred from path')

      this.routeManager.addRoute({
        httpMethod,
        path: this.prefixPathWithNamespaces(path),
        controller: controllerOrMiddleware as typeof PsychicController,
        action,
      })
    }
  }

  private checkPathForInvalidChars(path: string) {
    if (path.includes('{'))
      throw new Error(`
The provided route "${path}" contains characters that are not supported.
If you are trying to write a uri param, you will need to use the
param syntax, which is a prefixing colon, rather than using brackets
to surround the param.

provided route: "${path}"
suggested fix:  "${convertRouteParams(path)}"
`)
  }

  public namespace(namespace: string, cb: (router: PsychicNestedRouter) => void) {
    const nestedRouter = new PsychicNestedRouter(this.app, this.routeManager, {
      namespaces: this.currentNamespaces,
    })

    this.runNestedCallbacks(namespace, nestedRouter, cb)
  }

  public scope(scope: string, cb: (router: PsychicNestedRouter) => void) {
    const nestedRouter = new PsychicNestedRouter(this.app, this.routeManager, {
      namespaces: this.currentNamespaces,
    })

    this.runNestedCallbacks(scope, nestedRouter, cb, { treatNamespaceAsScope: true })
  }

  public resources(
    path: string,
    optionsOrCb?: ResourcesOptions | ((router: PsychicNestedRouter) => void),
    cb?: (router: PsychicNestedRouter) => void,
  ) {
    return this.makeResource(path, optionsOrCb, cb, true)
  }

  public resource(
    path: string,
    optionsOrCb?: ResourcesOptions | ((router: PsychicNestedRouter) => void),
    cb?: (router: PsychicNestedRouter) => void,
  ) {
    return this.makeResource(path, optionsOrCb, cb, false)
  }

  public collection(cb: (router: PsychicNestedRouter) => void) {
    const replacedNamespaces = this.currentNamespaces.slice(0, this.currentNamespaces.length - 1)
    const nestedRouter = new PsychicNestedRouter(this.app, this.routeManager, {
      namespaces: replacedNamespaces,
    })
    const currentNamespace = replacedNamespaces[replacedNamespaces.length - 1]
    if (!currentNamespace)
      throw new Error('Must be within a `resources` declaration to call the collection method')

    cb(nestedRouter)
  }

  private makeResource(
    path: string,
    optionsOrCb: ResourcesOptions | ((router: PsychicNestedRouter) => void) | undefined,
    cb: ((router: PsychicNestedRouter) => void) | undefined,
    plural: boolean,
  ) {
    if (cb) {
      if (typeof optionsOrCb === 'function')
        throw new Error('cannot pass a function as a second arg when passing 3 args')
      this._makeResource(path, optionsOrCb as ResourcesOptions, cb, plural)
    } else {
      if (typeof optionsOrCb === 'function') this._makeResource(path, undefined, optionsOrCb, plural)
      else this._makeResource(path, optionsOrCb, undefined, plural)
    }
  }

  private _makeResource(
    path: string,
    options: ResourcesOptions | undefined,
    cb: ((router: PsychicNestedRouter) => void) | undefined,
    plural: boolean,
  ) {
    const nestedRouter = new PsychicNestedRouter(this.app, this.routeManager, {
      namespaces: this.currentNamespaces,
    })

    const { only, except } = options || {}
    let resourceMethods: ResourcesMethodType[] = plural ? ResourcesMethods : ResourceMethods

    if (only) {
      resourceMethods = only
    } else if (except) {
      resourceMethods = resourceMethods.filter(m => !except.includes(m))
    }

    const originalCurrentNamespaces = this.currentNamespaces
    this.makeRoomForNewIdParam(nestedRouter)
    this.runNestedCallbacks(path, nestedRouter, cb, { asMember: plural, resourceful: true })
    this.currentNamespaces = originalCurrentNamespaces

    resourceMethods.forEach(action => {
      applyResourcefulAction(path, action, nestedRouter, options, plural)
    })
  }

  private runNestedCallbacks(
    namespace: string,
    nestedRouter: PsychicNestedRouter,
    cb?: (router: PsychicNestedRouter) => void,
    {
      asMember = false,
      resourceful = false,
      treatNamespaceAsScope = false,
    }: {
      asMember?: boolean
      resourceful?: boolean
      treatNamespaceAsScope?: boolean
    } = {},
  ) {
    this.addNamespace(namespace, resourceful, { nestedRouter, treatNamespaceAsScope })

    if (asMember) {
      this.addNamespace(':id', resourceful, { nestedRouter, treatNamespaceAsScope: true })
    }

    if (cb) cb(nestedRouter)

    this.removeLastNamespace(nestedRouter)
    if (asMember) this.removeLastNamespace(nestedRouter)
  }

  private addNamespace(
    namespace: string,
    resourceful: boolean,
    {
      nestedRouter,
      treatNamespaceAsScope,
    }: {
      nestedRouter?: PsychicNestedRouter
      treatNamespaceAsScope?: boolean
    } = {},
  ) {
    this.currentNamespaces = [
      ...this.currentNamespaces,
      {
        namespace,
        resourceful,
        isScope: treatNamespaceAsScope || false,
      },
    ]

    if (nestedRouter) nestedRouter.currentNamespaces = this.currentNamespaces
  }

  private removeLastNamespace(nestedRouter?: PsychicNestedRouter) {
    this.currentNamespaces.pop()
    if (nestedRouter) nestedRouter.currentNamespaces = this.currentNamespaces
  }

  private makeRoomForNewIdParam(nestedRouter?: PsychicNestedRouter) {
    this.currentNamespaces = [
      ...this.currentNamespaces.map((namespace, index) => {
        const previousNamespace = this.currentNamespaces[index - 1]
        if (namespace.namespace === ':id' && previousNamespace) {
          return {
            ...namespace,
            namespace: `:${camelize(pluralize.singular(previousNamespace.namespace))}Id`,
          }
        } else return namespace
      }),
    ]
    if (nestedRouter) nestedRouter.currentNamespaces = this.currentNamespaces
  }

  private get validationErrorLoggingEnabled(): boolean {
    return debuglog('psychic').enabled
  }

  /**
   * Automatically rescue certain errors and convert them into status codes.
   * Validation errors (OpenAPI or otherwise) are converted to 400. When a
   * controller deliberately returns field-level validation details for display
   * to an end user, prefer a 400 response carrying an errors payload in the
   * same shape as Dream#errors: { errors: { field: ['message'] } }.
   *
   * Philosophy: do not return information unless it is explicitly intended for
   * that information to be used by a front-end interface supporting
   * user-visible validation (e.g. an email must be formatted correctly).
   *
   * By default, do not provide an attacker with any visibility into which layer
   * of the application rejected their request.
   */
  public async handle(
    controller: typeof PsychicController,
    action: string,
    {
      ctx,
    }: {
      ctx: Koa.Context
    },
  ) {
    const controllerInstance = this._initializeController(controller, ctx, action)
    if (typeof controllerInstance[action as keyof typeof controllerInstance] !== 'function') {
      controllerInstance['koaSendStatus'](404)
      return
    }

    try {
      await controllerInstance.runAction()
    } catch (error) {
      const err = error as Error

      // Koa sends the answer each branch below writes, deliberate or not: an
      // action that opted out of Koa's response (`ctx.respond = false`, e.g.
      // to write it through `ctx.res`) and failed before sending anything has
      // given that response up
      if (!ctx.headerSent) ctx.respond = true

      if (errorIsRescuableHttpError(err)) {
        const httpErr = err as HttpError
        if (httpErrorHasBody(httpErr)) {
          controllerInstance['koaSendHttpErrorJson'](httpErr)
        } else {
          controllerInstance['koaSendStatus'](httpErr.status)
        }
      } else if (errorIsDeliberateKoaHttpError(err)) {
        // a deliberate 4xx or 501–510 from Koa's ctx.throw: a handled
        // response, like the psychic HttpErrors above, not a server error
        controllerInstance['koaSendDeliberateKoaHttpError'](err)
      } else if (err instanceof RecordNotFound || err instanceof CannotSaveMissingDream) {
        controllerInstance['koaSendStatus'](404)
      } else if (err instanceof DataIncompatibleWithDatabaseField) {
        /**
         * See comment at top of this method for philosophy of 400
         */
        controllerInstance['koaSendStatus'](400)
      } else if (err instanceof ValidationError) {
        if (this.validationErrorLoggingEnabled) {
          PsychicApp.log(
            util.inspect(
              {
                type: 'validator',
                errors: err.errors || {},
              },
              { depth: ERROR_LOGGING_DEPTH },
            ),
          )
        }

        /**
         * See comment at top of this method for philosophy of 400
         */
        controllerInstance['koaSendStatus'](400)
      } else if (err instanceof OpenapiRequestValidationFailure) {
        if (this.validationErrorLoggingEnabled) {
          PsychicApp.log(
            util.inspect(
              {
                type: 'openapi',
                errors: err.errors,
                target: err.target,
              },
              { depth: ERROR_LOGGING_DEPTH },
            ),
          )
        }

        /**
         * See comment at top of this method for philosophy of 400
         */
        controllerInstance['koaSendStatus'](400)
      } else if (err instanceof ParamValidationError) {
        if (this.validationErrorLoggingEnabled) {
          PsychicApp.log(
            util.inspect(
              {
                type: 'validator',
                errors: {
                  [err.paramName]: err.errorMessages,
                },
              },
              { depth: ERROR_LOGGING_DEPTH },
            ),
          )
        }

        /**
         * See comment at top of this method for philosophy of 400
         */
        controllerInstance['koaSendStatus'](400)
      } else if (err instanceof ParamValidationErrors) {
        if (this.validationErrorLoggingEnabled) {
          PsychicApp.log(
            util.inspect(
              {
                type: 'validator',
                errors: err.errors,
              },
              { depth: ERROR_LOGGING_DEPTH },
            ),
          )
        }

        /**
         * See comment at top of this method for philosophy of 400
         */
        controllerInstance['koaSendStatus'](400)
      } else {
        // a server error: psychic answers it itself, whether or not any
        // server:error hooks are registered, and never hands it to Koa's
        // default error handler
        PsychicApp.logWithLevel('error', util.inspect(err, { depth: ERROR_LOGGING_DEPTH }))

        // default server-error response, which server:error hooks may
        // reshape; with no hooks registered, it is the response. A server
        // error's data is never sent
        if (!ctx.headerSent) {
          ctx.status = 500
          ctx.body = ''
        }

        try {
          for (const hook of PsychicApp.getOrFail().specialHooks.serverError) {
            await hook(err, ctx)
          }
        } catch (error) {
          if (EnvInternal.isDevelopmentOrTest) {
            // In development and test, we want to throw so that, for example, double-setting of
            // status headers throws an error in specs. We couldn't figure out how to write
            // a spec for ensuring that such errors made it through because Supertest would
            // respond with the first header sent, which was successful, and the exception only
            // happened when Jest ended the spec.
            //
            // Koa's default error handler crashes, sending no response, on an error whose
            // status it cannot set, such as the psychic 500 a hook re-throws; it is handed
            // a plain Error wrapping such an error instead. The error re-thrown is recorded,
            // so the error-boundary middleware passes it straight through to Koa instead of
            // running the hooks a second time; any other error thrown on this request, e.g.
            // by middleware around the router, is answered by the boundary as usual.
            throw rethrownHookError(error)
          } else {
            PsychicApp.logWithLevel(
              'error',
              `
                Something went wrong while attempting to call your custom server:error hooks.
                Psychic will rescue errors thrown here to prevent the server from crashing.
                The error thrown is:
              `,
            )
            PsychicApp.logWithLevel('error', error)
          }
        }
      }
    }
  }

  public _initializeController(ControllerClass: typeof PsychicController, ctx: Koa.Context, action: string) {
    return new ControllerClass(ctx, {
      action,
    })
  }
}

export class PsychicNestedRouter extends PsychicRouter {
  public router: KoaRouter
  constructor(
    koaApp: Koa | null,
    routeManager: RouteManager,
    {
      namespaces = [],
    }: {
      namespaces?: NamespaceConfig[]
    } = {},
  ) {
    super(koaApp)
    this.router = new KoaRouter()
    this.currentNamespaces = namespaces
    this.routeManager = routeManager
  }
}
