import PsychicServer from '../../../src/server/index.js'
import withLoopbackAgent from '../helpers/withLoopbackAgent.js'

describe('the values of a form sent to an endpoint that declares one', () => {
  // Boots a server of its own: specRequest's server is booted once per process
  // and shared by every spec file, so it does not have this example's settings.
  async function send(path: string, contentType: string, body: string) {
    const server = new PsychicServer()
    await server.boot()
    const res = await withLoopbackAgent(server.koaApp, agent =>
      agent.post(`/form-body-conversion-tests/${path}`).set('Content-Type', contentType).send(body),
    )
    return { status: res.status, params: (res.body as { params?: Record<string, unknown> }).params }
  }

  const sendForm = (path: string, body: string) => send(path, 'application/x-www-form-urlencoded', body)
  const sendJson = (path: string, body: object) => send(path, 'application/json', JSON.stringify(body))

  describe.each([
    ['that validates its request body', '', 400],
    ['that does not validate its request body', '-without-validation', 200],
  ])('at an endpoint %s', (_, suffix, misfitStatus) => {
    context('a body that is one of several variants', () => {
      it.each<[string, object]>([
        ['kind=numbered&code=7', { kind: 'numbered', code: 7 }],
        ['code=7&kind=numbered', { kind: 'numbered', code: 7 }],
        ['kind=lettered&code=007', { kind: 'lettered', code: '007' }],
        ['kind=numbered&value=a', { kind: 'numbered', value: 'a' }],
        ['kind=lettered&value=a', { kind: 'lettered', value: ['a'] }],
        ['kind=lettered&value=', { kind: 'lettered', value: [] }],
        ['kind=lettered&count=7', { kind: 'lettered', count: 7 }],
      ])('reads %s as the variant it fits does, and as JSON holding that is read', async (body, expected) => {
        const form = await sendForm(`variants${suffix}`, body)
        expect(form).toEqual({ status: 200, params: expected })
        expect(await sendJson(`variants${suffix}`, expected)).toEqual(form)
      })

      // code is left as the text it may be, and count is a number either way
      it('converts what every variant agrees on when the form fits none', async () => {
        const { status, params } = await sendForm(`variants${suffix}`, 'kind=other&code=007&count=7')
        expect(status).toEqual(misfitStatus)
        if (status === 200) expect(params).toEqual({ kind: 'other', code: '007', count: 7 })
      })
    })

    it.each(['oneOfNumberedFirst', 'oneOfLetteredFirst', 'anyOfNumberedFirst', 'anyOfLetteredFirst'])(
      'reads %s by the variant it fits, whatever order they are declared in',
      async name => {
        const numbered = await sendForm(`fields${suffix}`, `${name}[kind]=numbered&${name}[code]=007`)
        expect(numbered).toEqual({ status: 200, params: { [name]: { kind: 'numbered', code: 7 } } })

        const lettered = await sendForm(`fields${suffix}`, `${name}[kind]=lettered&${name}[code]=007`)
        expect(lettered).toEqual({ status: 200, params: { [name]: { kind: 'lettered', code: '007' } } })
      },
    )

    it.each<[string, object]>([
      ['textOrInteger=007', { textOrInteger: '007' }],
      ['textOrInteger=9007199254740993', { textOrInteger: '9007199254740993' }],
      ['integerOrText=007', { integerOrText: '007' }],
      ['booleanOrText=true', { booleanOrText: 'true' }],
      ['integerOrAuto=5', { integerOrAuto: 5 }],
      ['integerOrAuto=auto', { integerOrAuto: 'auto' }],
      ['tagsOrNull=a', { tagsOrNull: ['a'] }],
      ['tagsOrNull[]=a&tagsOrNull[]=b', { tagsOrNull: ['a', 'b'] }],
      ['tagsOrNull=', { tagsOrNull: [] }],
      ['nullableObject[count]=5', { nullableObject: { count: 5 } }],
      ['nullableObject=', { nullableObject: null }],
      [
        'union[inner][kind]=numbered&union[inner][code]=7',
        { union: { inner: { kind: 'numbered', code: 7 } } },
      ],
      // fits every branch, and each converts the field it declares
      [
        'overlapping[note]=1&overlapping[count]=2&overlapping[active]=true',
        { overlapping: { note: '1', count: 2, active: true } },
      ],
    ])('reads %s, declared with anyOf or oneOf, as a type it fits', async (body, expected) => {
      expect(await sendForm(`fields${suffix}`, body)).toEqual({ status: 200, params: expected })
    })

    it.each<[string, object]>([
      ['price=-1.50', { price: -1.5 }],
      ['price=.5', { price: 0.5 }],
      ['price=1e3', { price: 1000 }],
      ['price=+5+', { price: 5 }],
      ['count=007', { count: 7 }],
      ['count=5.0', { count: 5 }],
    ])('reads %s as a number', async (body, expected) => {
      expect(await sendForm(`fields${suffix}`, body)).toEqual({ status: 200, params: expected })
    })

    it.each<[string, object]>([
      ['count=+', { count: ' ' }],
      ['count=%0A', { count: '\n' }],
      ['price=%20%20', { price: '  ' }],
      ['nullableCount=+', { nullableCount: ' ' }],
      ['ids[]=+', { ids: [' '] }],
      ['count=0x10', { count: '0x10' }],
      ['price=0b1', { price: '0b1' }],
      ['price=1e999', { price: '1e999' }],
      ['count=1.5', { count: '1.5' }],
    ])('does not read %s as a number', async (body, asText) => {
      const { status, params } = await sendForm(`fields${suffix}`, body)
      expect(status).toEqual(misfitStatus)
      if (status === 200) expect(params).toEqual(asText)
    })

    it.each([
      'nullableEnum',
      'nullableDate',
      'nullableDateTime',
      'nullableBigint',
      'nullableDecimal',
      'nullableTextWithMinLength',
    ])('reads a blank %s, which takes null and not an empty string, as null', async name => {
      expect(await sendForm(`fields${suffix}`, `${name}=`)).toEqual({ status: 200, params: { [name]: null } })
    })

    it.each(['nullableText', 'nullableEnumWithBlank'])(
      'leaves a blank %s, which takes an empty string, as one',
      async name => {
        expect(await sendForm(`fields${suffix}`, `${name}=`)).toEqual({ status: 200, params: { [name]: '' } })
      },
    )

    it.each<[string, object]>([
      ['date=', { date: '' }],
      ['nullableDate=tomorrow', { nullableDate: 'tomorrow' }],
    ])('leaves %s, which does not fit, as text', async (body, asText) => {
      const { status, params } = await sendForm(`fields${suffix}`, body)
      expect(status).toEqual(misfitStatus)
      if (status === 200) expect(params).toEqual(asText)
    })
  })

  it('converts the other values of an object that fits no branch of its union', async () => {
    const body = 'nullableObject[count]=abc&nullableObject[price]=1.5'
    expect(await sendForm('fields-without-validation', body)).toEqual({
      status: 200,
      params: { nullableObject: { count: 'abc', price: 1.5 } },
    })
  })

  it('reads blank nullable columns of a body taken from a model as null', async () => {
    const body = 'name=&species=&lastSeenAt=&collarCount='
    expect(await sendForm('model-form', body)).toEqual({
      status: 200,
      params: { name: '', species: null, lastSeenAt: null, collarCount: null },
    })
  })
})
