import PsychicApp from '../../../src/psychic-app/index.js'
import PsychicServer from '../../../src/server/index.js'
import FormBodyTestsController from '../../../test-app/src/app/controllers/FormBodyTestsController.js'
import withLoopbackAgent from '../helpers/withLoopbackAgent.js'

const FORM = 'application/x-www-form-urlencoded'
const JSON_TYPE = 'application/json'

describe('an endpoint whose requestBody declares a contentType', () => {
  // Boots a server of its own: specRequest's server is booted once per process
  // and shared by every spec file, so it does not have this example's settings.
  async function send(path: string, contentType: string, body: string) {
    const server = new PsychicServer()
    await server.boot()
    const res = await withLoopbackAgent(server.koaApp, agent =>
      agent.post(`/form-body-tests/${path}`).set('Content-Type', contentType).send(body),
    )
    const { params, rawBody } = res.body as { params?: Record<string, unknown>; rawBody?: string }
    return { status: res.status, accept: res.get('Accept'), body: res.body as unknown, params, rawBody }
  }

  const sendForm = (path: string, body: string) => send(path, FORM, body)
  const sendJson = (path: string, body: object) => send(path, JSON_TYPE, JSON.stringify(body))

  const TWENTY_ONE_ITEMS = Array.from({ length: 21 }, (_, i) => `items[${i}][quantity]=${i}`).join('&')

  describe.each([
    ['that validates its request body', 'form'],
    ['that does not validate its request body', 'form-without-validation'],
  ])('a form sent to an endpoint %s', (_, path) => {
    it('fills params with values in their declared types', async () => {
      const { status, params } = await sendForm(
        path,
        [
          'count=5',
          'price=1.5',
          'active=true',
          'size=2',
          'note=7',
          'nullableCount=',
          'amenities[]=wifi&amenities[]=pool',
          'ids=1&ids=2',
          'nested[count]=3',
          'items[0][quantity]=4',
        ].join('&'),
      )

      expect(status).toEqual(200)
      expect(params).toEqual({
        count: 5,
        price: 1.5,
        active: true,
        size: '2',
        note: '7',
        nullableCount: null,
        amenities: ['wifi', 'pool'],
        ids: [1, 2],
        nested: { count: 3 },
        items: [{ quantity: 4 }],
      })
    })

    it.each<[string, unknown]>([
      ['amenities=wifi', { count: 1, amenities: ['wifi'] }],
      ['amenities[]=wifi', { count: 1, amenities: ['wifi'] }],
      ['amenities=', { count: 1, amenities: [] }],
      ['ids=7', { count: 1, ids: [7] }],
    ])('reads %s, for a declared array, as an array', async (field, expected) => {
      expect((await sendForm(path, `count=1&${field}`)).params).toEqual(expected)
    })

    it('fills params when the app has the body parser take only JSON', async () => {
      PsychicApp.getOrFail().set('json', { enableTypes: ['json'] })
      expect((await sendForm(path, 'count=5&amenities=wifi')).params).toEqual({
        count: 5,
        amenities: ['wifi'],
      })
    })

    // AJV tries each branch on what the one before made of the value, which
    // alone would give '7', null and null
    it.each<[string, unknown]>([
      ['code=007', { count: 1, code: '007' }],
      ['limit=0', { count: 1, limit: 0 }],
      ['optIn=false', { count: 1, optIn: false }],
      ['limit=&optIn=', { count: 1, limit: null, optIn: null }],
    ])('converts %s, declared with anyOf, once', async (field, expected) => {
      expect((await sendForm(path, `count=1&${field}`)).params).toEqual(expected)
    })

    it('leaves a number JSON cannot hold as text', async () => {
      const { status, params } = await sendForm(path, 'count=1&price=Infinity')
      if (path === 'form') expect(status).toEqual(400)
      else expect(params).toEqual({ count: 1, price: 'Infinity' })
    })

    // form-without-validation has AJV remove undeclared fields, which applies
    // to the copy that request validation checks, for JSON too
    it('keeps a field the endpoint does not declare', async () => {
      expect((await sendForm(path, 'count=1&other=2')).params).toEqual({ count: 1, other: '2' })
    })

    it('keeps the form as it was sent in ctx.request.rawBody', async () => {
      const { params, rawBody } = await sendForm(path, 'count=007&note=a+b%21')
      expect(params).toEqual({ count: 7, note: 'a b!' })
      expect(rawBody).toEqual('count=007&note=a+b%21')
    })
  })

  context('when the endpoint validates its request body', () => {
    it.each([
      'count=abc',
      'count=',
      'count=1&active=on',
      'count=1&size=9',
      'note=without+the+required+count',
    ])('answers %s, which does not fit, with a 400', async body => {
      expect((await sendForm('form', body)).status).toEqual(400)
    })

    // past 20 items the parser gives an object with numeric keys, which must
    // not pass for a list of one
    it('answers a list of 21 objects with a 400', async () => {
      expect((await sendForm('form', `count=1&${TWENTY_ONE_ITEMS}`)).status).toEqual(400)
    })
  })

  context('when the endpoint does not validate its request body', () => {
    it('leaves each value that does not fit as text, and converts the others', async () => {
      const { status, params } = await sendForm(
        'form-without-validation',
        'count=abc&price=1.5&active=on&nested[count]=x&ids[]=1&ids[]=y&ids[]=3&nullableCount=8',
      )

      expect(status).toEqual(200)
      expect(params).toEqual({
        count: 'abc',
        price: 1.5,
        active: 'on',
        nested: { count: 'x' },
        ids: [1, 'y', 3],
        nullableCount: 8,
      })
    })

    it('does not make a list of one out of a list of 21 objects', async () => {
      const { params } = await sendForm('form-without-validation', TWENTY_ONE_ITEMS)
      expect(Array.isArray(params!.items)).toEqual(false)
      expect(Object.keys(params!.items as object)).toHaveLength(21)
    })
  })

  context('when the endpoint declares both content types', () => {
    const expectConvertedForm = async () => {
      const { status, params } = await sendForm('form-or-json', 'count=7&amenities=wifi')
      expect(status).toEqual(200)
      expect(params).toEqual({ count: 7, amenities: ['wifi'] })
    }

    const expectJsonHeldToItsTypes = async () => {
      expect((await sendJson('form-or-json', { count: '7' })).status).toEqual(400)
      expect((await sendJson('form-or-json', { amenities: 'wifi' })).status).toEqual(400)
      expect((await sendJson('form-or-json', { count: 7, amenities: ['wifi'] })).params).toEqual({
        count: 7,
        amenities: ['wifi'],
      })
    }

    it('converts a form and never JSON, when the form comes first', async () => {
      await expectConvertedForm()
      await expectJsonHeldToItsTypes()
    })

    it('converts a form and never JSON, when the JSON comes first', async () => {
      await expectJsonHeldToItsTypes()
      await expectConvertedForm()
    })
  })

  context('when the endpoint declares only a form', () => {
    it.each<[string, boolean]>([
      ['off', false],
      ['on', true],
    ])('answers JSON with a 415 that names the form, with refuseUndeclaredForms %s', async (_, setting) => {
      const action = vi.spyOn(FormBodyTestsController.prototype, 'form')
      PsychicApp.getOrFail().set('refuseUndeclaredForms', setting)

      const { status, accept, body } = await sendJson('form', { count: 5 })
      expect(status).toEqual(415)
      expect(accept).toEqual(FORM)
      expect(body).toEqual(`This endpoint takes ${FORM}.`)
      expect(action).not.toHaveBeenCalled()
    })

    it.each(['application/vnd.api+json', 'Application/JSON; charset=utf-8'])(
      'answers %s with a 415',
      async contentType => {
        expect((await send('form', contentType, '{"count":5}')).status).toEqual(415)
      },
    )

    it('answers a type the app has its body parser read as JSON with a 415', async () => {
      PsychicApp.getOrFail().set('json', { extendTypes: { json: ['text/plain'] } })
      expect((await send('form', 'text/plain', '{"count":5}')).status).toEqual(415)
    })
  })

  context('when the endpoint declares JSON, which is what it takes when it says nothing', () => {
    it('takes JSON, and a form as text, as an endpoint that says nothing does', async () => {
      expect((await sendJson('json', { count: 5 })).params).toEqual({ count: 5 })
      expect((await sendForm('json', 'note=hi')).params).toEqual({ note: 'hi' })
      expect((await sendForm('json', 'count=5')).status).toEqual(400)
      expect((await sendForm('json', 'amenities=wifi')).status).toEqual(400)
    })
  })

  it('converts a form for a body taken from a model, so paramsFor accepts it', async () => {
    const { status, params } = await sendForm(
      'model-form',
      'name=Aster&collarCountInt=5&likesWalks=true&favoriteTreats=efishy+feesh',
    )
    expect(status).toEqual(200)
    expect(params).toEqual({
      name: 'Aster',
      collarCountInt: 5,
      likesWalks: true,
      favoriteTreats: ['efishy feesh'],
    })
  })

  it.each([
    ['a serializer', 'serializer-form'],
    ['a serializer, on a controller that is in no OpenAPI document', 'undocumented-form'],
    [
      'a serializer, on a controller that names a document the app does not configure',
      'unconfigured-document-form',
    ],
  ])('converts a form for a body described by %s', async (_, path) => {
    const { status, params } = await sendForm(path, 'amenities=wifi&count=5')
    expect(status).toEqual(200)
    expect(params).toEqual({ amenities: ['wifi'], count: 5 })
  })

  it('passes on a form whose fields the endpoint does not describe', async () => {
    const { status, params } = await sendForm('undescribed-form', 'a=1&b[c]=2')
    expect(status).toEqual(200)
    expect(params).toEqual({ a: '1', b: { c: '2' } })
  })

  context("the app's own body parser options", () => {
    it('holds a declared form to formLimit', async () => {
      PsychicApp.getOrFail().set('json', { enableTypes: ['json'], formLimit: '1kb' })
      expect((await sendForm('form', `count=1&note=${'x'.repeat(2048)}`)).status).toEqual(413)
      expect((await sendForm('form', 'count=1')).status).toEqual(200)
    })

    it('reads a declared form as a form when detectJSON says every body is JSON', async () => {
      PsychicApp.getOrFail().set('json', { detectJSON: () => true })
      expect((await sendForm('form', 'count=1')).params).toEqual({ count: 1 })
    })

    it('calls onError once for a declared form that fails to parse', async () => {
      const onError = vi.fn<(err: Error) => void>()
      PsychicApp.getOrFail().set('json', { formLimit: '1kb', onError })
      await sendForm('undescribed-form', `note=${'x'.repeat(2048)}`)
      expect(onError).toHaveBeenCalledTimes(1)
    })
  })
})
