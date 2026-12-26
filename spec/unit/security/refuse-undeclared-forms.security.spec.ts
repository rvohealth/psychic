import Koa from 'koa'
import http2 from 'node:http2'
import { AddressInfo } from 'node:net'
import PsychicApp from '../../../src/psychic-app/index.js'
import PsychicServer from '../../../src/server/index.js'
import FormBodyTestsController from '../../../test-app/src/app/controllers/FormBodyTestsController.js'
import UsersController from '../../../test-app/src/app/controllers/UsersController.js'
import withLoopbackAgent from '../helpers/withLoopbackAgent.js'

// A page on any site can post a form here without the browser first asking the
// app, and Psychic parses forms unless told not to, so its fields reach the
// params of an action written for JSON. psy.set('refuseUndeclaredForms', true)
// answers it with a 415 unless the action declares that it takes a form.

const FORM = 'application/x-www-form-urlencoded'
const JSON_TYPE = 'application/json'

type Headers = Record<string, string>

describe('psy.set("refuseUndeclaredForms", …), a form sent to an action that does not declare one', () => {
  // Boots a server of its own: specRequest's server is booted once per process
  // and shared by every spec file, so it does not have this example's settings.
  async function send(path: string, body: string, headers: Headers = {}) {
    const server = new PsychicServer()
    await server.boot()
    return await withLoopbackAgent(server.koaApp, agent =>
      agent
        .post(path)
        .set({ 'Content-Type': FORM, ...headers })
        .send(body),
    )
  }

  function mountAfterRoutes() {
    const mounted = vi.fn<(body: unknown) => void>()
    app.use('after-routes', async (ctx: Koa.Context, next) => {
      if (ctx.path !== '/dashboard') {
        await next()
        return
      }
      mounted(ctx.request.body)
      ctx.body = 'dashboard'
    })
    return mounted
  }

  let app: PsychicApp

  beforeEach(() => {
    app = PsychicApp.getOrFail()
  })

  context.each<[string, () => void]>([
    ['when the app never sets it', () => {}],
    ['when it is false', () => app.set('refuseUndeclaredForms', false)],
  ])('%s', (_, configure) => {
    beforeEach(configure)

    it('gives the form to the action', async () => {
      const res = await send('/form-body-tests/json', 'note=hi')
      expect(res.status).toEqual(200)
      expect(res.body).toEqual({ params: { note: 'hi' }, rawBody: 'note=hi' })
    })

    it('leaves the form unparsed when enableTypes leaves forms out', async () => {
      app.set('json', { enableTypes: ['json'] })
      const res = await send('/form-body-tests/json', 'note=hi')
      expect(res.status).toEqual(200)
      expect(res.body).toEqual({ params: {} })
    })
  })

  context('when it is on', () => {
    beforeEach(() => {
      app.set('refuseUndeclaredForms', true)
    })

    it.each([
      ['declares nothing about its request body', '/pets'],
      ['declares JSON', '/form-body-tests/json'],
      ['has no @OpenAPI', '/cast-param-test'],
    ])('answers a form with a 415 when the action %s', async (_, path) => {
      const res = await send(path, 'note=hi')
      expect(res.status).toEqual(415)
      expect(res.get('Accept')).toEqual(JSON_TYPE)
      expect(res.body).toEqual(`This endpoint takes ${JSON_TYPE}.`)
    })

    it('does not run the action', async () => {
      const action = vi.spyOn(UsersController.prototype, 'ping')
      expect((await send('/ping', 'note=hi')).status).toEqual(415)
      expect(action).not.toHaveBeenCalled()
    })

    it('refuses before the form is parsed', async () => {
      // a form over the size limit is a 413 once the parser has it
      const tooLarge = `note=${'x'.repeat(60 * 1024)}`
      expect((await send('/form-body-tests/json', tooLarge)).status).toEqual(415)
      expect((await send('/form-body-tests/undescribed-form', tooLarge)).status).toEqual(413)
    })

    // the browser lets a page send each of these without asking the app, and
    // the body parser reads each as a form
    it.each([
      'application/x-www-form-urlencoded;charset=UTF-8',
      'application/x-www-form-urlencoded;',
      'Application/X-WWW-Form-Urlencoded',
    ])('refuses a form sent as %s', async contentType => {
      expect(
        (await send('/form-body-tests/json', 'note=hi', { 'Content-Type': contentType })).status,
      ).toEqual(415)
    })

    it('refuses a type the app has its body parser read as a form', async () => {
      app.set('json', { extendTypes: { form: ['application/x-custom-form'] } })
      const res = await send('/form-body-tests/json', 'note=hi', {
        'Content-Type': 'application/x-custom-form',
      })
      expect(res.status).toEqual(415)
    })

    it('refuses a form sent in chunks, with no Content-Length', async () => {
      const server = new PsychicServer()
      await server.boot()
      const res = await withLoopbackAgent(server.koaApp, async agent => {
        const request = agent
          .post('/form-body-tests/json')
          .set({ 'Content-Type': FORM, 'Transfer-Encoding': 'chunked' })
        request.write('note=hi')
        return await request
      })
      expect(res.status).toEqual(415)
    })

    // an app can serve HTTP/2 itself, with psy.override('server:start', …)
    it.each<[string, string | undefined, number]>([
      ['refuses a form', 'note=hi', 415],
      ['leaves a post with an empty body to the action', undefined, 200],
    ])('%s sent over HTTP/2, with no Content-Length', async (_, body, expected) => {
      const server = new PsychicServer()
      await server.boot()
      // eslint-disable-next-line @typescript-eslint/no-misused-promises
      const http2Server = http2.createServer(server.koaApp.callback())
      await new Promise<void>(resolve => http2Server.listen(0, '127.0.0.1', resolve))
      const client = http2.connect(`http://127.0.0.1:${(http2Server.address() as AddressInfo).port}`)

      try {
        const status = await new Promise((resolve, reject) => {
          const request = client.request(
            { ':method': 'POST', ':path': '/form-body-tests/json', 'content-type': FORM },
            { endStream: body === undefined },
          )
          request.on('response', headers => resolve(headers[':status'])).on('error', reject)
          if (body !== undefined) request.end(body)
        })
        expect(status).toEqual(expected)
      } finally {
        client.destroy()
        await new Promise(resolve => http2Server.close(resolve))
      }
    })

    it.each(['/form-body-tests/json/', '/FORM-BODY-TESTS/json'])(
      'refuses a form at %s, which reaches the same action',
      async path => {
        expect((await send(path, 'note=hi', { 'Content-Type': JSON_TYPE })).status).toEqual(400)
        expect((await send(path, 'note=hi')).status).toEqual(415)
      },
    )

    it('gives a form to an action that declares one', async () => {
      const res = await send('/form-body-tests/form', 'count=5')
      expect(res.status).toEqual(200)
      expect(res.body).toEqual({ params: { count: 5 }, rawBody: 'count=5' })
      expect((await send('/form-body-tests/form-or-json', 'count=5')).status).toEqual(200)
    })

    it('gives JSON to an action that does not declare a form', async () => {
      const res = await send('/form-body-tests/json', '{"count":5}', { 'Content-Type': JSON_TYPE })
      expect(res.status).toEqual(200)
      expect(res.body).toEqual({ params: { count: 5 }, rawBody: '{"count":5}' })
    })

    it.each([
      ['a multipart form', 'multipart/form-data; boundary=x', '--x\r\n\r\n--x--\r\n'],
      ['raw text', 'text/plain', 'note=hi'],
      ['a post with an empty body', FORM, ''],
    ])('leaves %s to the action, with nothing from it in params', async (_, contentType, body) => {
      const action = vi.spyOn(FormBodyTestsController.prototype, 'jsonOnly')
      const res = await send('/form-body-tests/json', body, { 'Content-Type': contentType })
      expect(res.status).toEqual(200)
      expect((res.body as { params: unknown }).params).toEqual({})
      expect(action).toHaveBeenCalledTimes(1)
    })

    it('leaves a form for a Koa mount as it was', async () => {
      const mounted = mountAfterRoutes()
      expect((await send('/dashboard', 'note=hi')).status).toEqual(200)
      expect(mounted).toHaveBeenCalledWith({ note: 'hi' })
    })

    it('leaves a form for a route given Koa middleware as it was', async () => {
      const res = await send('/middleware-test', 'note=hi')
      expect(res.status).toEqual(200)
      expect(res.body).toEqual('post middleware test')
    })

    it('answers a form for an unknown route with a 404', async () => {
      expect((await send('/no-such-route', 'note=hi')).status).toEqual(404)
    })

    context('with originCheck on too', () => {
      const fromSibling: Headers = {
        Host: 'api.example.com',
        Origin: 'https://media.example.com',
        'Sec-Fetch-Site': 'same-site',
      }

      beforeEach(() => {
        app.set('originCheck', true)
      })

      it.each(['/form-body-tests/json', '/form-body-tests/form'])(
        'answers a form a sibling host posts to %s with a 403',
        async path => {
          expect((await send(path, 'count=5', fromSibling)).status).toEqual(403)
        },
      )

      it('gives a declared form that no browser sent to its action', async () => {
        expect((await send('/form-body-tests/form', 'count=5')).status).toEqual(200)
      })
    })
  })
})
