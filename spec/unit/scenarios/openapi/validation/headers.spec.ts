import { specRequest as request } from '@rvoh/psychic-spec-helpers'
import OpenapiEndpointRenderer from '../../../../../src/openapi-renderer/endpoint.js'
import OpenapiPayloadValidator from '../../../../../src/openapi-renderer/helpers/OpenapiPayloadValidator.js'
import { PsychicApp, PsychicServer } from '../../../../../src/package-exports/index.js'

describe('openapi validation', () => {
  beforeEach(async () => {
    await request.init(PsychicServer)
  })

  context('headers', () => {
    context('with validation active on this openapi endpoint', () => {
      beforeEach(() => {
        // stubbing psychicApp to ensure that it does not produce a false positive
        vi.spyOn(PsychicApp.prototype, 'openapiValidationIsActive').mockReturnValue(false)

        vi.spyOn(OpenapiEndpointRenderer.prototype, 'shouldValidateHeaders').mockReturnValue(true)
      })

      context('with valid headers', () => {
        it('permits the request', async () => {
          const res = await request.get('/headersOpenapiTest', 200, {
            headers: {
              myDate: '2020-01-01',
              myOptionalDate: '2020-01-01',
              myOptionalInt: '123.0',
            },
          })
          expect(res.body).toEqual({
            myDate: '2020-01-01',
            myOptionalDate: '2020-01-01',
            myOptionalInt: '123.0',
          })
        })
      })

      context('with invalid headers', () => {
        it('denies the request', async () => {
          const res = await request.get('/headersOpenapiTest', 400, {
            headers: {
              myDate: '2020-01-ABC',
              myOptionalDate: '2020-01-ABC',
              myOptionalInt: '123.01',
            },
          })
          expect(res.body).toEqual({})
        })

        it('throws an error naming the endpoint, the document and each failing path, never the submitted values', async () => {
          const validateSpy = vi.spyOn(OpenapiPayloadValidator.prototype, 'validateOpenapiHeaders')

          const res = await request.get('/headersOpenapiTest', 400, {
            headers: {
              myDate: 'submitted-secret',
              myOptionalInt: 'submitted-secret',
            },
          })
          expect(res.body).toEqual({})

          const thrown = validateSpy.mock.results.find(result => result.type === 'throw')?.value as Error
          expect(thrown.name).toEqual('OpenapiRequestValidationFailure')
          expect(thrown.message).toEqual(
            `The headers sent to OpenapiValidationTestsController#headersOpenapiTest does not match its schema in the "default" OpenAPI document:
  /myDate must match format "date"
  /myOptionalInt must be integer`,
          )
        })
      })

      context('with missing required headers', () => {
        it('denies the request', async () => {
          const res = await request.get('/headersOpenapiTest', 400)
          expect(res.body).toEqual({})
        })
      })

      context('with missing non-required headers', () => {
        it('permits the request', async () => {
          await request.get('/headersOpenapiTest', 200, {
            headers: {
              myDate: '2020-01-01',
            },
          })
        })
      })
    })

    context('without validation active on this openapi endpoint', () => {
      context('with validation active on the PsychicApp', () => {
        beforeEach(() => {
          vi.spyOn(PsychicApp.prototype, 'openapiValidationIsActive').mockReturnValue(true)
        })

        context('with valid headers', () => {
          it('permits the request', async () => {
            await request.get('/headersOpenapiTest', 200, {
              headers: {
                myDate: '2020-01-01',
              },
            })
          })
        })

        context('with invalid headers', () => {
          it('denies the request', async () => {
            await request.get('/headersOpenapiTest', 400, {
              headers: {
                myDate: '2020-01-ABC',
              },
            })
          })
        })

        context('with missing required headers', () => {
          it('denies the request', async () => {
            await request.get('/headersOpenapiTest', 400)
          })
        })

        context('with missing non-required headers', () => {
          it('permits the request', async () => {
            await request.get('/headersOpenapiTest', 200, {
              headers: {
                myDate: '2020-01-01',
              },
            })
          })
        })
      })

      context('without validation active on the PsychicApp', () => {
        beforeEach(() => {
          vi.spyOn(PsychicApp.prototype, 'openapiValidationIsActive').mockReturnValue(false)
        })

        context('with valid headers', () => {
          it('permits the request', async () => {
            await request.get('/headersOpenapiTest', 200, {
              headers: {
                myDate: '2020-01-01',
              },
            })
          })
        })

        context('with invalid headers', () => {
          it('permits the request', async () => {
            await request.get('/headersOpenapiTest', 200, {
              headers: {
                myDate: '2020-01-ABC',
              },
            })
          })
        })

        context('with missing required headers', () => {
          it('permits the request', async () => {
            await request.get('/headersOpenapiTest', 200)
          })
        })

        context('with missing non-required headers', () => {
          it('permits the request', async () => {
            await request.get('/headersOpenapiTest', 200)
          })
        })
      })
    })
  })
})
