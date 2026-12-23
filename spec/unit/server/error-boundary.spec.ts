import { specRequest as request } from '@rvoh/psychic-spec-helpers'
import Koa from 'koa'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import * as util from 'node:util'
import { MockInstance } from 'vitest'
import UnrenderedModelInResponse from '../../../src/error/controller/UnrenderedModelInResponse.js'
import HttpStatusConflict from '../../../src/error/http/Conflict.js'
import { PsychicServer } from '../../../src/package-exports/index.js'
import PsychicApp from '../../../src/psychic-app/index.js'
import errorBoundaryMiddleware from '../../../src/server/helpers/errorBoundaryMiddleware.js'
import withLoopbackAgent from '../helpers/withLoopbackAgent.js'

describe('PsychicServer error boundary', () => {
  beforeEach(async () => {
    process.env.__PSYCHIC_HOOKS_TEST_CACHE = ''
    await request.init(PsychicServer)
  })

  function serverErrorHookCallCount() {
    return (process.env.__PSYCHIC_HOOKS_TEST_CACHE || '').split(',').filter(entry => entry === 'server:error')
      .length
  }

  // PsychicApp is initialized afresh before every spec (spec/unit/setup/hooks.ts),
  // so a hook added here lasts for one spec only
  function captureServerErrorHookErrors() {
    const hookErrors: Error[] = []
    PsychicApp.getOrFail().specialHooks.serverError.push(err => {
      hookErrors.push(err)
    })
    return hookErrors
  }

  // the cause the boundary reports with an HttpError's refused or unrenderable
  // data: a copy of the HttpError the middleware (test-app/src/conf/app.ts)
  // threw, with its class, status, message and stack, but not its data
  function expectHttpErrorWithoutDataAsCause(error: Error | undefined) {
    const cause = error?.cause as HttpStatusConflict
    expect(cause).toBeInstanceOf(HttpStatusConflict)
    expect(cause.constructor).toBe(HttpStatusConflict)
    expect(cause.status).toEqual(409)
    expect(cause.message).toEqual('Http status 409 thrown')
    expect(cause.stack).toContain('test-app/src/conf/app.ts')
    expect(Object.hasOwn(cause, 'data')).toBe(false)
  }

  // the email and password digest of the model the middleware's HttpError
  // data holds (middlewareUser in test-app/src/conf/app.ts)
  const middlewareUserFields = ['middleware@password-digest', 'middleware-password-digest']

  function expectNoMiddlewareUserFields(text: string) {
    for (const field of middlewareUserFields) expect(text).not.toContain(field)
  }

  // everything the error a server:error hook receives holds, hidden
  // properties such as `cause` included, at any depth
  function everythingIn(error: Error | undefined) {
    return util.inspect(error, { depth: null, showHidden: true })
  }

  context('an error thrown from middleware (never reaching the router)', () => {
    it('responds 500 and calls server:error hooks exactly once', async () => {
      await request.get('/middleware-error-500', 500)
      expect(serverErrorHookCallCount()).toEqual(1)
    })

    it('allows server:error hooks to shape the response', async () => {
      const res = await request.get('/middleware-error-shaped', 503)
      expect(res.body).toEqual({ shapedBy: 'server:error' })
      expect(serverErrorHookCallCount()).toEqual(1)
    })
  })

  context('an error thrown from a controller action', () => {
    it('still calls server:error hooks exactly once', async () => {
      await request.get('/internal-server-error', 500)
      expect(serverErrorHookCallCount()).toEqual(1)
    })
  })

  context('a 4xx-shaped middleware failure', () => {
    it('responds with the error status without calling server:error hooks (body parser 400)', async () => {
      const server = new PsychicServer()
      await server.boot()

      await withLoopbackAgent(server.koaApp, agent =>
        agent.post('/ping').set('content-type', 'application/json').send('this is not json').expect(400),
      )

      expect(serverErrorHookCallCount()).toEqual(0)
    })

    it('responds 413 to a body over the size limit without calling server:error hooks (body parser 413)', async () => {
      await request.post('/ping', 413, {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        data: { tooLarge: 'x'.repeat(60 * 1024) },
      })
      expect(serverErrorHookCallCount()).toEqual(0)
    })

    it('renders HttpError data as the response body without calling server:error hooks', async () => {
      const res = await request.get('/middleware-error-401', 401)
      expect(res.body).toEqual({ reason: 'custom middleware unauthorized' })
      expect(serverErrorHookCallCount()).toEqual(0)
    })

    it('renders a serializer passed as HttpError data', async () => {
      const res = await request.get('/middleware-error-409-with-serializer', 409)
      expect(res.body).toEqual({ conflictReason: 'taken' })
    })

    it('renders an array of serializers passed as HttpError data', async () => {
      const res = await request.get('/middleware-error-409-with-serializer-array', 409)
      expect(res.body).toEqual([{ conflictReason: 'taken' }])
    })
  })

  context('an HttpError thrown from middleware whose data holds a model', () => {
    let logWithLevelSpy: MockInstance

    beforeEach(() => {
      logWithLevelSpy = vi.spyOn(PsychicApp, 'logWithLevel')
    })

    it('responds 500 with an empty body and calls server:error hooks, logging the path and the model', async () => {
      const res = await request.get('/middleware-error-409-with-model', 500)
      expect(res.body).toEqual({})
      expect(res.text).not.toContain('middleware@conflict')
      expect(serverErrorHookCallCount()).toEqual(1)

      const errors = logWithLevelSpy.mock.calls.filter(([level]) => level === 'error')
      expect(errors).toHaveLength(1)
      expect(errors[0]![1]).toContain('UnrenderedModelInResponse')
      expect(errors[0]![1]).toContain('path: existing[0]')
      expect(errors[0]![1]).toContain('value: User (a Dream model)')
      expect(errors[0]![1]).not.toContain('controller:')
    })

    it('reports the refusal with the HttpError the middleware threw, without its data, as its cause, logging both', async () => {
      const hookErrors = captureServerErrorHookErrors()

      const res = await request.get('/middleware-error-409-with-model-with-password-digest', 500)
      expect(res.text).toEqual('')

      expect(hookErrors).toHaveLength(1)
      expect(hookErrors[0]).toBeInstanceOf(UnrenderedModelInResponse)
      expectHttpErrorWithoutDataAsCause(hookErrors[0])

      const errors = logWithLevelSpy.mock.calls.filter(([level]) => level === 'error')
      expect(errors).toHaveLength(1)
      expect(errors[0]![1]).toContain('[cause]: HttpStatusConflict')
    })

    it('never logs any of the model’s fields, nor passes them to server:error hooks', async () => {
      const hookErrors = captureServerErrorHookErrors()

      const res = await request.get('/middleware-error-409-with-model-with-password-digest', 500)
      expectNoMiddlewareUserFields(res.text)

      const errors = logWithLevelSpy.mock.calls.filter(([level]) => level === 'error')
      expect(errors).toHaveLength(1)
      expectNoMiddlewareUserFields(String(errors[0]![1]))

      expect(hookErrors).toHaveLength(1)
      expectNoMiddlewareUserFields(everythingIn(hookErrors[0]))
    })
  })

  context('an HttpError thrown from middleware whose serializer data fails to render', () => {
    let logWithLevelSpy: MockInstance

    beforeEach(() => {
      logWithLevelSpy = vi.spyOn(PsychicApp, 'logWithLevel')
    })

    it('responds 500 with an empty body and calls server:error hooks, logging the render error', async () => {
      const res = await request.get('/middleware-error-409-with-failing-serializer', 500)
      expect(res.text).toEqual('')
      expect(serverErrorHookCallCount()).toEqual(1)

      const errors = logWithLevelSpy.mock.calls.filter(([level]) => level === 'error')
      expect(errors).toHaveLength(1)
      expect(errors[0]![1]).toContain('middleware serializer render failed')
    })

    it('reports the render error, keeping its own stack, with the HttpError the middleware threw, without its data, as its cause, logging both', async () => {
      const hookErrors = captureServerErrorHookErrors()

      const res = await request.get('/middleware-error-409-with-failing-serializer', 500)
      expect(res.text).toEqual('')

      expect(hookErrors).toHaveLength(1)
      expect(hookErrors[0]!.message).toEqual('middleware serializer render failed')
      expect(hookErrors[0]!.stack).toContain('middleware serializer render failed')
      expectHttpErrorWithoutDataAsCause(hookErrors[0])

      const errors = logWithLevelSpy.mock.calls.filter(([level]) => level === 'error')
      expect(errors).toHaveLength(1)
      expect(errors[0]![1]).toContain('[cause]: HttpStatusConflict')
    })

    it('never logs the fields of a model the data holds, nor passes them to server:error hooks', async () => {
      const hookErrors = captureServerErrorHookErrors()

      // Dream's serializer renderer refuses the model a serializer's attribute holds
      const res = await request.get('/middleware-error-409-with-model-in-serializer-output', 500)
      expect(res.text).toEqual('')
      expectNoMiddlewareUserFields(res.text)

      const errors = logWithLevelSpy.mock.calls.filter(([level]) => level === 'error')
      expect(errors).toHaveLength(1)
      expectNoMiddlewareUserFields(String(errors[0]![1]))

      expect(hookErrors).toHaveLength(1)
      expectHttpErrorWithoutDataAsCause(hookErrors[0])
      expectNoMiddlewareUserFields(everythingIn(hookErrors[0]))
    })

    it('keeps a cause the render error already has', async () => {
      const hookErrors = captureServerErrorHookErrors()

      await request.get('/middleware-error-409-with-failing-serializer-with-cause', 500)

      expect(hookErrors).toHaveLength(1)
      expect(hookErrors[0]!.message).toEqual('middleware serializer render failed')
      expect(hookErrors[0]!.cause).toEqual('its own cause')
    })

    it('reports a frozen render error, which cannot take a cause, as it is', async () => {
      const hookErrors = captureServerErrorHookErrors()

      const res = await request.get('/middleware-error-409-with-failing-serializer-frozen', 500)
      expect(res.text).toEqual('')

      expect(hookErrors).toHaveLength(1)
      expect(hookErrors[0]!.message).toEqual('middleware serializer render failed')
      expect(hookErrors[0]!.cause).toBeUndefined()
    })
  })

  context('a deliberate 5xx HttpError thrown from middleware', () => {
    it('renders a serializer passed as HttpError data without calling server:error hooks', async () => {
      const res = await request.get('/middleware-error-503-with-serializer', 503)
      expect(res.body).toEqual({ conflictReason: 'taken' })
      expect(serverErrorHookCallCount()).toEqual(0)
    })
  })

  // the response can no longer be shaped, so the boundary hands the error to
  // Koa's default error handler, which marks it `headerSent` and only logs it
  // (Koa never ends such a response, so this is not a request-level spec)
  context('an error thrown from middleware after the response headers were sent', () => {
    function contextWithHeadersSent() {
      const app = new Koa()
      app.on('error', () => {})
      const req = new IncomingMessage(new Socket())
      const res = new ServerResponse(req)
      Object.defineProperty(res, 'headersSent', { value: true })
      return app.createContext(req, res)
    }

    async function errorTheBoundaryThrows(ctx: Koa.Context, err: Error) {
      try {
        await errorBoundaryMiddleware()(ctx, () => Promise.reject(err))
      } catch (thrown) {
        return thrown as Error
      }
      throw new Error('expected the error boundary to throw')
    }

    it("is handed to Koa's error handler unchanged when Koa can handle it", async () => {
      const ctx = contextWithHeadersSent()
      const err = new Error('thrown after the headers were sent')

      expect(await errorTheBoundaryThrows(ctx, err)).toBe(err)
    })

    it("wraps a frozen error, which Koa's error handler cannot mark, instead of crashing that handler", async () => {
      const ctx = contextWithHeadersSent()
      const err = Object.freeze(new Error('frozen'))

      const thrown = await errorTheBoundaryThrows(ctx, err)
      expect(thrown.cause).toBe(err)
      expect(() => ctx.onerror(thrown)).not.toThrow()
    })
  })
})
