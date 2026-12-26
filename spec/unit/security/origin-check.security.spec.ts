import Koa from 'koa'
import { PsychicServer } from '../../../src/package-exports/index.js'
import PsychicApp from '../../../src/psychic-app/index.js'
import UsersController from '../../../test-app/src/app/controllers/UsersController.js'
import withLoopbackAgent from '../helpers/withLoopbackAgent.js'

// A page on a sibling host (another host under the same registrable domain)
// is same-site, so the browser sends the app's SameSite=Strict cookies with a
// form it posts here, and CORS stops that page from reading the answer, not
// from sending the request. psy.set('originCheck', …) refuses the request.

const OWN_HOST = 'api.example.com'
const OWN_ORIGIN = 'https://api.example.com'
const SIBLING_ORIGIN = 'https://media.example.com'
const TRUSTED_ORIGIN = 'https://app.example.com'
const OTHER_TRUSTED_ORIGIN = 'https://admin.example.com'

const REFUSAL = "Refused by the origin check: this request came from an origin the app doesn't trust."

type Headers = Record<string, string>
type SendOptions = {
  method?: 'get' | 'head' | 'options' | 'post' | 'put' | 'patch' | 'delete'
  path?: string
}

describe('psy.set("originCheck", …), requests a browser sends from an origin the app does not trust', () => {
  // Boots a server of its own: specRequest's server is booted once per process
  // and shared by every spec file, so it does not have this example's settings.
  async function send(headers: Headers, { method = 'post', path = '/ping' }: SendOptions = {}) {
    const server = new PsychicServer()
    await server.boot()
    return await withLoopbackAgent(server.koaApp, agent =>
      agent[method](path).set({ Host: OWN_HOST, ...headers }),
    )
  }

  async function sendMalformedJson(headers: Headers) {
    const server = new PsychicServer()
    await server.boot()
    return await withLoopbackAgent(server.koaApp, agent =>
      agent
        .post('/ping')
        .set({ Host: OWN_HOST, 'Content-Type': 'application/json', ...headers })
        .send('{"malformed'),
    )
  }

  const fromSibling: Headers = { Origin: SIBLING_ORIGIN, 'Sec-Fetch-Site': 'same-site' }
  const fromTrusted: Headers = { Origin: TRUSTED_ORIGIN, 'Sec-Fetch-Site': 'same-site' }

  let app: PsychicApp

  beforeEach(() => {
    app = PsychicApp.getOrFail()
    app.set('cors', { credentials: true, origin: TRUSTED_ORIGIN })
  })

  context('when the app never sets it', () => {
    it('answers a request from a sibling origin', async () => {
      expect((await send(fromSibling)).status).toEqual(200)
    })
  })

  context('when it is false', () => {
    it('answers a request from a sibling origin', async () => {
      app.set('originCheck', false)
      expect((await send(fromSibling)).status).toEqual(200)
    })
  })

  context('when it is on', () => {
    beforeEach(() => {
      app.set('originCheck', true)
    })

    it('refuses a request from a sibling origin with a 403, without running the action', async () => {
      const action = vi.spyOn(UsersController.prototype, 'ping')
      const res = await send(fromSibling)

      expect(res.status).toEqual(403)
      expect(res.body).toEqual(REFUSAL)
      expect(action).not.toHaveBeenCalled()
    })

    it.each(['put', 'patch', 'delete'] as const)('refuses %s from a sibling origin', async method => {
      expect((await send(fromSibling, { method })).status).toEqual(403)
    })

    it.each(['get', 'head', 'options'] as const)('lets %s from a sibling origin through', async method => {
      expect((await send(fromSibling, { method })).status).toEqual(200)
    })

    it('refuses before the body is parsed', async () => {
      expect((await sendMalformedJson(fromSibling)).status).toEqual(403)
      // the same body from a trusted origin reaches the parser
      expect((await sendMalformedJson(fromTrusted)).status).toEqual(400)
    })

    it('refuses before a Koa middleware mounted after the routes runs', async () => {
      const mounted = vi.fn<(ctx: Koa.Context) => void>()
      app.use('after-routes', async (ctx, next) => {
        if (ctx.path !== '/dashboard') {
          await next()
          return
        }
        mounted(ctx)
        ctx.body = 'dashboard'
      })

      expect((await send(fromSibling, { path: '/dashboard' })).status).toEqual(403)
      expect(mounted).not.toHaveBeenCalled()

      expect((await send(fromTrusted, { path: '/dashboard' })).status).toEqual(200)
      expect(mounted).toHaveBeenCalledTimes(1)
    })

    it('refuses a request from another site', async () => {
      const res = await send({ Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site' })
      expect(res.status).toEqual(403)
    })

    it('refuses a request the browser marks as from elsewhere that has no Origin', async () => {
      expect((await send({ 'Sec-Fetch-Site': 'same-site' })).status).toEqual(403)
    })

    it('does not take the Origin naming its own host over a Sec-Fetch-Site that says otherwise', async () => {
      expect((await send({ Origin: OWN_ORIGIN, 'Sec-Fetch-Site': 'same-site' })).status).toEqual(403)
    })

    it.each(['same-origin', 'none'])('lets a request with Sec-Fetch-Site: %s through', async site => {
      expect((await send({ Origin: OWN_ORIGIN, 'Sec-Fetch-Site': site })).status).toEqual(200)
    })

    context('without Sec-Fetch-Site', () => {
      it('refuses a sibling origin', async () => {
        expect((await send({ Origin: SIBLING_ORIGIN })).status).toEqual(403)
      })

      it('refuses an Origin that is not a URL', async () => {
        expect((await send({ Origin: OWN_HOST })).status).toEqual(403)
      })

      it('lets a request with no Origin, which no browser sends, through', async () => {
        expect((await send({})).status).toEqual(200)
      })

      it.each([OWN_ORIGIN, `http://${OWN_HOST}`])(
        "lets %s, whose host is the request's own, through, whatever the scheme",
        async origin => {
          expect((await send({ Origin: origin })).status).toEqual(200)
        },
      )

      it('refuses the same host on another port', async () => {
        expect((await send({ Origin: `${OWN_ORIGIN}:8443` })).status).toEqual(403)
      })

      it('lets a trusted origin through', async () => {
        expect((await send({ Origin: TRUSTED_ORIGIN })).status).toEqual(200)
      })
    })

    context('with Origin: null', () => {
      it.each<Headers>([{}, { 'Sec-Fetch-Site': 'same-site' }, { 'Sec-Fetch-Site': 'cross-site' }])(
        'refuses it with %j, even when the CORS origin names it',
        async headers => {
          app.set('cors', { origin: () => 'null' })
          expect((await send({ Origin: 'null', ...headers })).status).toEqual(403)
        },
      )

      it.each(['same-origin', 'none'])('lets it through with Sec-Fetch-Site: %s', async site => {
        expect((await send({ Origin: 'null', 'Sec-Fetch-Site': site })).status).toEqual(200)
      })
    })

    context('the origins it trusts are the ones the CORS origin answers for', () => {
      it.each<[string, () => unknown]>([
        ['a string', () => TRUSTED_ORIGIN],
        ['an array of one', () => [TRUSTED_ORIGIN]],
        ['an array of several', () => [OTHER_TRUSTED_ORIGIN, TRUSTED_ORIGIN]],
        [
          'a function returning a blank string for any other origin',
          () => (ctx: Koa.Context) => (ctx.get('Origin') === TRUSTED_ORIGIN ? TRUSTED_ORIGIN : ''),
        ],
        ['a function returning a trusted origin for any other origin', () => () => TRUSTED_ORIGIN],
        ['an async function', () => () => Promise.resolve(TRUSTED_ORIGIN)],
        ['a function returning an array', () => () => [OTHER_TRUSTED_ORIGIN, TRUSTED_ORIGIN]],
      ])('%s', async (_, origin) => {
        // an array is outside @koa/cors's types, though apps pass one
        app.set('cors', { origin: origin() as string })

        expect((await send(fromTrusted)).status).toEqual(200)
        expect((await send(fromSibling)).status).toEqual(403)
      })
    })

    // with credentials on, @koa/cors writes the caller's own Origin in place
    // of '*', so its response header names every origin as allowed
    context('when the CORS origin allows every origin, with credentials', () => {
      it.each<[string, () => unknown]>([
        ['absent', () => undefined],
        ["'*'", () => '*'],
        ["a function returning '*'", () => () => '*'],
        ["an async function returning '*'", () => () => Promise.resolve('*')],
      ])('trusts no origin when it is %s', async (_, origin) => {
        app.set('cors', { credentials: true, origin: origin() as string })

        const res = await send(fromSibling)
        expect(res.headers['access-control-allow-origin']).toEqual(SIBLING_ORIGIN)
        expect(res.status).toEqual(403)
        expect((await send({ Origin: OWN_ORIGIN })).status).toEqual(200)
      })
    })

    context('when the app never sets cors', () => {
      it("trusts only the request's own host", async () => {
        vi.spyOn(app, 'corsOptions', 'get').mockReturnValue(undefined)

        expect((await send(fromSibling)).status).toEqual(403)
        expect((await send(fromTrusted)).status).toEqual(403)
        expect((await send({ Origin: OWN_ORIGIN })).status).toEqual(200)
      })
    })
  })

  context('with an exempt function', () => {
    const fromProvider: Headers = { Origin: 'https://provider.example', 'Sec-Fetch-Site': 'cross-site' }

    it('lets the request it returns true for through, and still checks the rest', async () => {
      app.set('originCheck', { exempt: ctx => ctx.method === 'POST' && ctx.path === '/ping' })

      expect((await send(fromProvider)).status).toEqual(200)
      expect((await send(fromProvider, { method: 'put' })).status).toEqual(403)
      expect((await send(fromProvider, { path: '/users' })).status).toEqual(403)
    })

    it('is called only for a request the check would refuse', async () => {
      const exempt = vi.fn<(ctx: Koa.Context) => boolean>().mockReturnValue(false)
      app.set('originCheck', { exempt })

      await send(fromTrusted)
      await send({ Origin: OWN_ORIGIN, 'Sec-Fetch-Site': 'same-origin' })
      await send({})
      await send(fromSibling, { method: 'get' })
      expect(exempt).not.toHaveBeenCalled()

      await send(fromSibling)
      expect(exempt).toHaveBeenCalledTimes(1)
    })

    it.each<[string, unknown]>([
      ['a promise of true', Promise.resolve(true)],
      ['a truthy string', 'yes'],
      ['undefined', undefined],
    ])('refuses the request when it returns %s', async (_, returned) => {
      app.set('originCheck', { exempt: () => returned as boolean })
      expect((await send(fromProvider)).status).toEqual(403)
    })
  })
})
