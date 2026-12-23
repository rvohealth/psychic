import { ObjectSerializer } from '@rvoh/dream'
import { DreamCLI } from '@rvoh/dream/system'
import Koa from 'koa'
import * as path from 'node:path'
import { debuglog } from 'node:util'
import koaSession from 'koa-session'
import passport from 'koa-passport'
import { Strategy as LocalStrategy } from 'passport-local'
import * as winston from 'winston'
import PsychicDevtools from '../../../src/devtools/PsychicDevtools.js'
import HttpStatusConflict from '../../../src/error/http/Conflict.js'
import HttpStatusServiceUnavailable from '../../../src/error/http/ServiceUnavailable.js'
import HttpStatusUnauthorized from '../../../src/error/http/Unauthorized.js'
import EnvInternal from '../../../src/helpers/EnvInternal.js'
import PsychicApp from '../../../src/psychic-app/index.js'
import { throwServerErrorScenario } from '../app/controllers/ServerErrorsController.js'
import importDefault from '../app/helpers/importDefault.js'
import srcPath from '../app/helpers/srcPath.js'
import User from '../app/models/User.js'
import UserHolderSerializer from '../app/serializers/ViewModels/UserHolderSerializer.js'
import UserHolder from '../app/view-models/UserHolder.js'
import AppEnv from './AppEnv.js'
import inflections from './inflections.js'
import routesCb from './routes.js'

const debugEnabled = debuglog('psychic').enabled

export default async (psy: PsychicApp) => {
  await psy.load('controllers', srcPath('app', 'controllers'), path => importDefault(path))
  await psy.load('services', srcPath('app', 'services'), path => importDefault(path))
  await psy.load('initializers', srcPath('conf', 'initializers'), path => importDefault(path))

  psy.set('appName', 'testapp')
  psy.set('packageManager', 'pnpm')
  psy.set('importExtension', '.js') // this is the default, but just making sure we can set it
  psy.set('apiOnly', false)
  psy.set('apiRoot', srcPath('..', '..'))
  psy.set('inflections', inflections)
  psy.set('routes', routesCb)
  psy.set('encryption', {
    cookies: {
      current: {
        algorithm: 'aes-256-gcm',
        key: process.env.APP_ENCRYPTION_KEY!,
      },
      legacy: {
        algorithm: 'aes-256-gcm',
        key: process.env.LEGACY_APP_ENCRYPTION_KEY!,
      },
    },
  })

  psy.set('httpServerOptions', {
    // provide default http or https server options to the root http/https server
  })

  if (AppEnv.isProduction) {
    psy.set(
      'logger',
      winston.createLogger({
        level: 'info',
        format: winston.format.json(),
        defaultMeta: { service: 'user-service' },
        transports: [
          //
          // - Write all logs with importance level of `error` or less to `error.log`
          // - Write all logs with importance level of `info` or less to `combined.log`
          //
          new winston.transports.File({
            filename: 'error.log',
            // level: 'error'
          }),
          new winston.transports.File({ filename: 'combined.log' }),
        ],
      }),
    )
  }

  psy.set('paths', {
    apiRoutes: 'test-app/src/conf/routes.ts',
    controllers: 'test-app/src/app/controllers',
    services: 'test-app/src/app/services',
    controllerSpecs: 'test-app/spec/unit/controllers',
  })

  // set options to configure openapi integration
  psy.set('openapi', {
    outputFilepath: path.join('test-app', 'src', 'openapi', 'openapi.json'),
    servers: [{ url: 'howyadoin.com', variables: { region: { default: 'a', enum: ['a', 'b'] } } }],
    syncTypes: true,
    validate: { all: true },
    defaults: {
      headers: {
        ['custom-header']: {
          required: false,
          description: 'custom header',
        },
      },

      responses: {
        418: {
          $ref: '#/components/responses/CustomResponse',
        },
        490: {
          $ref: '#/components/responses/CustomResponse',
        },
      },

      securitySchemes: {
        bearerToken: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'custom auth token',
        },
      },

      security: [{ bearerToken: [] }],

      components: {
        responses: {
          CustomResponse: {
            description: 'my custom response',
            content: {
              'application/json': {
                schema: {
                  type: 'string',
                },
              },
            },
          },
        },
        schemas: {
          CustomSchema: {
            type: 'string',
          },

          // this is used by openapi validation tests
          // to ensure that validating against default
          // schema objects is still permitted.
          CustomSchemaObject: {
            type: 'object',
            properties: {
              myField: { type: 'string' },
            },
          },
        },
      },
    },
  })

  psy.set('openapi', 'mobile', {
    outputFilepath: path.join('test-app', 'src', 'openapi', 'mobile.openapi.json'),
    suppressResponseEnums: true,
  })

  psy.set('openapi', 'internal', {
    outputFilepath: path.join('test-app', 'src', 'openapi', 'internal.openapi.json'),
  })

  // exercised by the OpenAPI-derived enum sync unit specs (cross-chain and
  // multi-site union cases live in this spec)
  psy.set('openapi', 'enumTest', {
    outputFilepath: path.join('test-app', 'src', 'openapi', 'enumTest.openapi.json'),
  })

  psy.set('openapi', 'admin', {
    info: {
      title: 'admin',
      description: 'admin desc',
      version: '1.1.1',
    },
    outputFilepath: path.join('test-app', 'src', 'openapi', 'admin.openapi.json'),
    defaults: {
      headers: {
        ['custom-admin-header']: {
          required: true,
          description: 'custom admin header',
        },
      },

      responses: {
        490: {
          $ref: '#/components/responses/CustomAdminResponse',
        },
      },

      securitySchemes: {
        bearerToken: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'custom admin auth token',
        },
      },

      security: [{ bearerToken: [] }],

      components: {
        responses: {
          CustomAdminResponse: {
            description: 'my custom admin response',
            content: {
              'application/json': {
                schema: {
                  type: 'string',
                },
              },
            },
          },
        },
        schemas: {
          CustomAdminSchema: {
            type: 'string',
          },
        },
      },
    },
  })

  // set options to pass to koa-bodyparser when middleware is booted
  psy.set('json', {
    jsonLimit: '20mb',
  })

  // set options to pass to @koa/cors when middleware is booted
  psy.set('cors', {
    credentials: true,
    origin: (ctx: Koa.Context) => {
      const allowedOrigins = [process.env.CLIENT_HOST || 'http://localhost:3000']
      const origin = ctx.get('Origin')
      if (allowedOrigins.includes(origin)) return origin
      return allowedOrigins[0]!
    },
  })

  // set options for cookie usage
  psy.set('cookie', {
    maxAge: {
      days: 4,
    },
  })

  // ******
  // HOOKS:
  // ******
  psy.use(async (_ctx, next) => {
    __forTestingOnly('use')
    await next()
  })

  psy.use('before-middleware', async (_ctx, next) => {
    __forTestingOnly('use:before-middleware')
    await next()
  })

  psy.use('after-middleware', async (_ctx, next) => {
    __forTestingOnly('use:after-middleware')
    await next()
  })

  // middleware used by spec/unit/server/error-boundary.spec.ts to verify that
  // errors thrown outside the router (i.e. in middleware) are captured by
  // psychic's error boundary, which escalates server errors to server:error
  // hooks
  psy.use(async (ctx, next) => {
    // the same errors spec/unit/scenarios/response-statuses/deliberate-5xx.spec.ts
    // throws from a controller action, thrown here from middleware instead
    const serverErrorScenario = /^\/middleware-server-errors\/([^/]+)$/.exec(ctx.path)?.[1]
    if (serverErrorScenario) throwServerErrorScenario(ctx, serverErrorScenario)

    // the same errors, thrown once the router has answered the server error
    // a controller action threw (spec/unit/server/server-error-response.spec.ts)
    const scenarioAfterControllerServerError =
      /^\/middleware-server-errors-after-a-controller-server-error\/([^/]+)$/.exec(ctx.path)?.[1]
    if (scenarioAfterControllerServerError) {
      await next()
      throwServerErrorScenario(ctx, scenarioAfterControllerServerError)
    }

    switch (ctx.path) {
      case '/middleware-error-500':
        throw new Error('middleware error 500')

      case '/middleware-error-shaped':
        throw new Error('middleware error shaped')

      case '/middleware-error-401':
        throw new HttpStatusUnauthorized({ reason: 'custom middleware unauthorized' })

      case '/middleware-error-409-with-serializer':
        throw new HttpStatusConflict(MiddlewareConflictSerializer())

      case '/middleware-error-409-with-serializer-array':
        throw new HttpStatusConflict([MiddlewareConflictSerializer()])

      case '/middleware-error-503-with-serializer':
        throw new HttpStatusServiceUnavailable(MiddlewareConflictSerializer())

      // a nested serializer whose render throws, which the boundary answers
      // as a server error
      case '/middleware-error-409-with-failing-serializer':
        throw new HttpStatusConflict({ existing: MiddlewareFailingSerializer() })

      // a serializer whose render throws an error that already has a cause,
      // which the boundary keeps
      case '/middleware-error-409-with-failing-serializer-with-cause':
        throw new HttpStatusConflict(
          MiddlewareFailingSerializer(
            () => new Error('middleware serializer render failed', { cause: 'its own cause' }),
          ),
        )

      // a serializer whose render throws a frozen error, which cannot be
      // given a cause
      case '/middleware-error-409-with-failing-serializer-frozen':
        throw new HttpStatusConflict(
          MiddlewareFailingSerializer(() => Object.freeze(new Error('middleware serializer render failed'))),
        )

      // plain data holding a model, which the boundary refuses to send
      case '/middleware-error-409-with-model':
        throw new HttpStatusConflict({ existing: [User.new({ email: 'middleware@conflict' })] })

      // plain data holding a model with a password digest, which the boundary
      // refuses to send, and whose fields it must not log
      case '/middleware-error-409-with-model-with-password-digest':
        throw new HttpStatusConflict({ existing: [middlewareUser()] })

      // a serializer whose attribute's value is a model with a password
      // digest: Dream refuses to render it, and the boundary must not log the
      // model's fields
      case '/middleware-error-409-with-model-in-serializer-output':
        throw new HttpStatusConflict(UserHolderSerializer(new UserHolder(middlewareUser())))

      default:
        await next()
    }
  })

  // run a callback on server boot (but before routes are processed)
  psy.on('server:init:before-middleware', () => {
    __forTestingOnly('server:init:before-middleware')
  })

  psy.on('server:init:after-middleware', () => {
    __forTestingOnly('server:init:after-middleware')
  })

  // run a callback after routes are done processing
  psy.on('server:init:after-routes', () => {
    __forTestingOnly('server:init:after-routes')
  })

  // run any time an error escalates to server:error hooks: a 500-level error
  // from a controller action, or an error raised outside the router (e.g. in
  // middleware), which psychic's error boundary captures
  psy.on('server:error', (err, ctx) => {
    __forTestingOnly('server:error')

    if (debugEnabled) {
      console.error(err)
    }

    if (err.message === 'middleware error shaped') {
      // used by spec/unit/server/error-boundary.spec.ts to prove that
      // server:error hooks can shape the response on the error-boundary path
      ctx.status = 503
      ctx.body = { shapedBy: 'server:error' }
    } else if (!ctx.headerSent) {
      ctx.status = 500
      ctx.body = ''
    } else if (EnvInternal.isDevelopmentOrTest) throw err
  })

  psy.on('server:start', async () => {
    __forTestingOnly('server:start')

    if (AppEnv.isDevelopment && AppEnv.boolean('CLIENT')) {
      DreamCLI.logger.logStartProgress('dev server starting...')

      await PsychicDevtools.launchDevServer('devReactApp', { port: 3000, cmd: 'pnpm client' })

      DreamCLI.logger.logEndProgress()
    }
  })

  psy.on('server:shutdown', () => {
    __forTestingOnly('server:shutdown')

    if (AppEnv.isDevelopment && AppEnv.boolean('CLIENT')) {
      DreamCLI.logger.logStartProgress('dev server closing...')

      PsychicDevtools.stopDevServer('devReactApp')

      DreamCLI.logger.logEndProgress()
    }
  })

  // begin: passport test setup
  psy.on('server:init:before-middleware', server => {
    server.koaApp.keys = ['psychic-test-secret']
    server.koaApp.use(koaSession({}, server.koaApp))
    server.koaApp.use(passport.initialize())
    server.koaApp.use(passport.session())
  })

  passport.serializeUser((user: User, done) => {
    done(null, user.id)
  })
  // eslint-disable-next-line @typescript-eslint/no-misused-promises
  passport.deserializeUser(async (id: number, done) => {
    try {
      const user = await User.findOrFail(id)
      done(null, user)
    } catch (error) {
      done(error)
    }
  })
  passport.use(
    // eslint-disable-next-line @typescript-eslint/no-misused-promises
    new LocalStrategy(async (email, password, cb) => {
      const user = await User.findBy({ email })
      if (!user) return cb(false)
      if (!(await user.checkPassword(password))) return cb(false)
      return cb(null, user)
    }),
  )
  // end: passport test setup
}

export function __forTestingOnly(message: string) {
  process.env.__PSYCHIC_HOOKS_TEST_CACHE ||= ''
  process.env.__PSYCHIC_HOOKS_TEST_CACHE += `,${message}`
}

// used by spec/unit/server/error-boundary.spec.ts: the unexposed field proves
// the builder is rendered rather than sent as is
const MiddlewareConflictSerializer = () =>
  ObjectSerializer({ conflictReason: 'taken', unexposed: 'secret' }).attribute('conflictReason', {
    openapi: 'string',
  })

// used by spec/unit/server/error-boundary.spec.ts: a model whose fields must
// never be logged or reach server:error hooks
const middlewareUser = () =>
  User.new({ email: 'middleware@password-digest', passwordDigest: 'middleware-password-digest' })

// used by spec/unit/server/error-boundary.spec.ts: a render failure inside the
// boundary is answered as a server error
const MiddlewareFailingSerializer = (
  renderError: () => Error = () => new Error('middleware serializer render failed'),
) =>
  ObjectSerializer({}).customAttribute(
    'conflictReason',
    () => {
      throw renderError()
    },
    { openapi: 'string' },
  )
