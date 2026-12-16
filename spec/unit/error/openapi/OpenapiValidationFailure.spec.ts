import OpenapiValidationFailure from '../../../../src/error/openapi/OpenapiValidationFailure.js'
import OpenapiEndpointRenderer from '../../../../src/openapi-renderer/endpoint.js'
import OpenapiPayloadValidator from '../../../../src/openapi-renderer/helpers/OpenapiPayloadValidator.js'
import { _testOnlyClearValidatorCache } from '../../../../src/openapi-renderer/helpers/validator-cache.js'
import UsersController from '../../../../test-app/src/app/controllers/UsersController.js'
import User from '../../../../test-app/src/app/models/User.js'

describe('OpenapiValidationFailure', () => {
  afterEach(() => {
    _testOnlyClearValidatorCache()
  })

  function failureFrom(validate: () => void): OpenapiValidationFailure {
    try {
      validate()
    } catch (err) {
      if (err instanceof OpenapiValidationFailure) return err
      throw err
    }
    throw new Error('expected validation to fail')
  }

  it('escapes bidirectional text controls in a path built from keys the client sent', () => {
    const renderer = new OpenapiEndpointRenderer(User, UsersController, 'update', {
      validate: { all: true },
      requestBody: {
        type: 'object',
        additionalProperties: 'integer',
      },
    })
    const failure = failureFrom(() =>
      new OpenapiPayloadValidator('default', renderer).validateOpenapiRequestBody({
        'a\u061c\u200e\u200f\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069b': 'submitted-secret',
      }),
    )

    expect(failure.message.split('\n')[1]).toEqual(
      '  /a\\u061c\\u200e\\u200f\\u202a\\u202b\\u202c\\u202d\\u202e\\u2066\\u2067\\u2068\\u2069b must be integer',
    )
  })
})
