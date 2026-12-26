import PsychicApp, { type BodyParserOptions } from '../../../src/psychic-app/index.js'
import PsychicServer from '../../../src/server/index.js'
import FormBodyTestsController from '../../../test-app/src/app/controllers/FormBodyTestsController.js'
import withLoopbackAgent from '../helpers/withLoopbackAgent.js'

const FORM = 'application/x-www-form-urlencoded'

// Which bodies count as a form, and which as JSON, on an endpoint that
// declares a form, in an app that has told its body parser to read more types
// than the usual ones.
describe('the body types an endpoint that declares a form recognizes', () => {
  // Boots a server of its own, after the example's settings are made: the body
  // parser is built from them at boot.
  async function send(path: string, contentType: string, body: string, jsonOptions?: BodyParserOptions) {
    if (jsonOptions) PsychicApp.getOrFail().set('json', jsonOptions)
    const server = new PsychicServer()
    await server.boot()
    const res = await withLoopbackAgent(server.koaApp, agent =>
      agent.post(`/form-body-tests/${path}`).set('Content-Type', contentType).send(body),
    )
    const { params, rawBody } = res.body as { params?: Record<string, unknown>; rawBody?: string }
    return { status: res.status, accept: res.get('Accept'), params, rawBody }
  }

  context('JSON sent to an endpoint that declares only a form', () => {
    // every type the body parser reads as JSON without being told to
    it.each([
      'application/json',
      'application/json-patch+json',
      'application/vnd.api+json',
      'application/csp-report',
      'application/reports+json',
      'application/scim+json',
    ])('is answered with a 415 when sent as %s', async contentType => {
      const action = vi.spyOn(FormBodyTestsController.prototype, 'form')
      const { status, accept } = await send('form', contentType, '{"count":5}')
      expect(status).toEqual(415)
      expect(accept).toEqual(FORM)
      expect(action).not.toHaveBeenCalled()
    })

    it.each<[string, () => boolean]>([
      ['true', () => true],
      // the body parser does not await detectJSON, so any promise is a yes
      ['a promise', () => Promise.resolve(false) as unknown as boolean],
    ])("is answered with a 415 when the app's detectJSON returns %s for it", async (_, answer) => {
      const action = vi.spyOn(FormBodyTestsController.prototype, 'form')
      const detectJSON = vi.fn(answer)
      const { status, accept } = await send('form', 'text/plain', '{"count":5}', { detectJSON })
      expect(status).toEqual(415)
      expect(accept).toEqual(FORM)
      expect(action).not.toHaveBeenCalled()
      expect(detectJSON).toHaveBeenCalledTimes(1)
    })
  })

  context("the app's detectJSON", () => {
    it('leaves a body it says is not JSON alone, and is asked once', async () => {
      const detectJSON = vi.fn(() => false)
      const { status, params } = await send('form-without-validation', 'text/plain', '{"count":5}', {
        detectJSON,
      })
      expect(status).toEqual(200)
      expect(params).toEqual({})
      expect(detectJSON).toHaveBeenCalledTimes(1)
    })

    it.each(['form-or-json', 'json'])(
      'has a body read as JSON by an endpoint that takes JSON (%s)',
      async path => {
        const { status, params } = await send(path, 'text/plain', '{"count":5}', { detectJSON: () => true })
        expect(status).toEqual(200)
        expect(params).toEqual({ count: 5 })
      },
    )

    it('does not turn a declared form into JSON', async () => {
      const { status, params } = await send('form', FORM, 'count=5', { detectJSON: () => true })
      expect(status).toEqual(200)
      expect(params).toEqual({ count: 5 })
    })

    it('does not have a post with an empty body refused', async () => {
      const { status } = await send('form-without-validation', 'text/plain', '', { detectJSON: () => true })
      expect(status).toEqual(200)
    })

    it('still has an error it throws handed to onError', async () => {
      const detectError = new Error('detectJSON failed')
      const onError = vi.fn<(err: Error) => void>()
      const { status } = await send('form-without-validation', 'text/plain', '{"count":5}', {
        detectJSON: () => {
          throw detectError
        },
        onError,
      })
      expect(status).toEqual(200)
      expect(onError.mock.calls.map(([err]) => err)).toEqual([detectError])
    })
  })

  context('a declared form, in an app whose extendTypes adds a type of form', () => {
    const extendTypes = { form: ['application/x-custom-form', 'application/x-other-form'] }

    it.each<[string, string, BodyParserOptions]>([
      ['the standard type', FORM, { extendTypes }],
      ['the standard type, with forms left out of enableTypes', FORM, { extendTypes, enableTypes: ['json'] }],
      ["the first of the app's own types", 'application/x-custom-form', { extendTypes }],
      ["the second of the app's own types", 'application/x-other-form', { extendTypes }],
    ])('is parsed when sent as %s', async (_, contentType, jsonOptions) => {
      const { status, params } = await send('form', contentType, 'count=1', jsonOptions)
      expect(status).toEqual(200)
      expect(params).toEqual({ count: 1 })
    })

    it('keeps its raw text, for checking the signature of a webhook', async () => {
      const { params, rawBody } = await send('undescribed-form', FORM, 'a=1', { extendTypes })
      expect(params).toEqual({ a: '1' })
      expect(rawBody).toEqual('a=1')
    })
  })
})
