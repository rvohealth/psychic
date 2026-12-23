import { specRequest as request } from '@rvoh/psychic-spec-helpers'
import * as util from 'node:util'
import { MockInstance } from 'vitest'
import UnrenderedModelInResponse from '../../../../src/error/controller/UnrenderedModelInResponse.js'
import HttpStatusConflict from '../../../../src/error/http/Conflict.js'
import PsychicApp from '../../../../src/psychic-app/index.js'
import PsychicServer from '../../../../src/server/index.js'
import User from '../../../../test-app/src/app/models/User.js'

// the actions are in test-app/src/app/controllers/UnrenderedResponseDataTestsController.ts
describe('a controller action sends plain data holding a model, view model or serializer builder', () => {
  let logWithLevelSpy: MockInstance
  let user: User

  beforeEach(async () => {
    logWithLevelSpy = vi.spyOn(PsychicApp, 'logWithLevel')
    user = await User.create({ email: 'unrendered@response', password: 'howyadoin', name: 'fredo' })
    await request.init(PsychicServer)
  })

  function loggedErrors() {
    return logWithLevelSpy.mock.calls
      .filter(([level]) => level === 'error')
      .map(([, message]) => String(message))
  }

  function expectLoggedRefusal(...fragments: string[]) {
    const errors = loggedErrors()
    expect(errors).toHaveLength(1)
    for (const fragment of fragments) expect(errors[0]).toContain(fragment)
  }

  context('a Dream model nested in plain data', () => {
    it('responds 500 with an empty body, naming the action, path, model and the serializer @OpenAPI names', async () => {
      const res = await request.get('/unrendered-response-data/model-under-declared-serializer', 500)
      expect(res.body).toEqual({})
      expectLoggedRefusal(
        'UnrenderedModelInResponse',
        'controller: UnrenderedResponseDataTestsController',
        'action: modelUnderDeclaredSerializer',
        'path: user',
        'value: User (a Dream model)',
        "serializer the endpoint's @OpenAPI decorator names: Circular/HelloSerializer",
      )
    })

    it('names the path inside an array, on an endpoint with no @OpenAPI decorator', async () => {
      const res = await request.get('/unrendered-response-data/model-in-results', 500)
      expect(res.body).toEqual({})
      expectLoggedRefusal('action: modelInResults', 'path: results[0]', 'value: User (a Dream model)')
      expect(loggedErrors()[0]).not.toContain('@OpenAPI decorator names')
    })

    it('names the path from the top-level array', async () => {
      await request.get('/unrendered-response-data/model-in-array-element', 500)
      expectLoggedRefusal('action: modelInArrayElement', 'path: [0].user')
    })

    it('never sends or logs any of the model’s fields', async () => {
      const res = await request.get('/unrendered-response-data/model-in-results', 500)
      expect(res.text).not.toContain(user.email)
      expect(loggedErrors()[0]).not.toContain(user.email)
    })
  })

  context('a view model nested in plain data', () => {
    it('responds 500 with an empty body, naming the view model', async () => {
      const res = await request.get('/unrendered-response-data/view-model', 500)
      expect(res.body).toEqual({})
      expectLoggedRefusal('action: viewModel', 'path: summary.viewModel', 'value: MyViewModel (a view model)')
    })
  })

  context('through every success helper', () => {
    it('refuses respond()', async () => {
      await request.get('/unrendered-response-data/respond-with-model', 500)
      expectLoggedRefusal('action: respondWithModel', 'path: user')
    })

    it('refuses created()', async () => {
      await request.get('/unrendered-response-data/created-with-model', 500)
      expectLoggedRefusal('action: createdWithModel', 'path: user')
    })

    it('refuses nonAuthoritativeInformation() (203)', async () => {
      await request.get('/unrendered-response-data/non-authoritative-information-with-model', 500)
      expectLoggedRefusal('action: nonAuthoritativeInformationWithModel', 'path: user')
    })
  })

  context('through an error helper', () => {
    it('responds 500 with an empty body instead of the 409', async () => {
      const res = await request.get('/unrendered-response-data/conflict-with-model', 500)
      expect(res.body).toEqual({})
      expectLoggedRefusal('action: conflictWithModel', 'path: user', 'value: User (a Dream model)')
    })
  })

  context('a Dream model given as the data of an error helper', () => {
    it('responds 500 with an empty body instead of the 409', async () => {
      const res = await request.get('/unrendered-response-data/conflict-with-model-as-data', 500)
      expect(res.body).toEqual({})
      expectLoggedRefusal('action: conflictWithModelAsData', 'path: (root)', 'value: User (a Dream model)')
    })
  })

  context('a serializer builder nested in plain data', () => {
    it('is rendered by its serializer, with the serializer passthrough', async () => {
      const res = await request.get('/unrendered-response-data/nested-serializer-builder', 200)
      expect(res.body).toEqual({
        conflict: { reason: 'taken', user: { id: user.id, howyadoin: 'howyadoin' } },
      })
    })

    it('is rendered in an array', async () => {
      const res = await request.get('/unrendered-response-data/nested-serializer-builder-array', 200)
      expect(res.body).toEqual({
        conflicts: [{ reason: 'taken', user: { id: user.id, howyadoin: 'howyadoin' } }],
      })
    })

    // The 409 body is the data the action passes to an error helper,
    // `this.conflict({ conflict: UserConflictSerializer({ reason: 'taken', user }) })`.
    // Nothing here is a serializer error: the example checks that a serializer
    // builder nested in an error helper's data is rendered, not sent raw.
    it('is rendered in the data of an error helper', async () => {
      const res = await request.get('/unrendered-response-data/nested-serializer-builder-in-conflict', 409)
      expect(res.body).toEqual({
        conflict: { reason: 'taken', user: { id: user.id, howyadoin: 'howyadoin' } },
      })
    })
  })

  // Dream's serializer renderer refuses a model in an attribute's value;
  // Psychic answers its error as it answers any server error a render throws
  context('a serializer whose attribute’s value is a Dream model', () => {
    async function expectRefused(path: string) {
      const res = await request.get(path, 500)
      expect(res.body).toEqual({})

      const errors = loggedErrors()
      expect(errors).toHaveLength(1)
      for (const field of [user.email, user.passwordDigest]) {
        expect(res.text).not.toContain(field)
        expect(errors[0]).not.toContain(field)
      }
    }

    it('is refused when a serializer builder given as the data renders it', async () => {
      await expectRefused('/unrendered-response-data/model-in-serializer-output')
    })

    it('is refused when a nested serializer builder renders it', async () => {
      await expectRefused('/unrendered-response-data/model-in-nested-serializer-output')
    })

    it('is refused when the default serializer of a view model given as the data renders it', async () => {
      await expectRefused('/unrendered-response-data/model-in-view-model-serializer-output')
    })

    it('is refused when the serializer the endpoint’s @OpenAPI decorator names renders it', async () => {
      await expectRefused('/unrendered-response-data/model-in-declared-serializer-output')
    })
  })

  context('the error reported when an error helper’s data is refused or fails to render', () => {
    // PsychicApp is initialized afresh before every spec (spec/unit/setup/hooks.ts),
    // so a hook added here lasts for one spec only
    function captureServerErrorHookErrors() {
      const hookErrors: Error[] = []
      PsychicApp.getOrFail().specialHooks.serverError.push(err => {
        hookErrors.push(err)
      })
      return hookErrors
    }

    // a copy of the HttpStatusConflict the action's `this.conflict(...)`
    // threw, with its class, status, message and stack, but not its data
    function expectConflictWithoutDataAsCause(error: Error | undefined, action: string) {
      const cause = error?.cause as HttpStatusConflict
      expect(cause).toBeInstanceOf(HttpStatusConflict)
      expect(cause.constructor).toBe(HttpStatusConflict)
      expect(cause.status).toEqual(409)
      expect(cause.message).toEqual('Http status 409 thrown')
      expect(cause.stack).toContain(`UnrenderedResponseDataTestsController.${action}`)
      expect(Object.hasOwn(cause, 'data')).toBe(false)
    }

    // the response, the log and everything the error a server:error hook
    // receives holds (hidden properties such as `cause` included, at any
    // depth) never contain the model's fields
    async function expectNoUserFields(path: string) {
      const hookErrors = captureServerErrorHookErrors()
      const res = await request.get(path, 500)
      expect(res.text).toEqual('')

      const errors = loggedErrors()
      expect(errors).toHaveLength(1)
      expect(hookErrors).toHaveLength(1)
      const everythingTheHookGets = util.inspect(hookErrors[0], { depth: null, showHidden: true })

      for (const field of [user.email, user.passwordDigest]) {
        expect(res.text).not.toContain(field)
        expect(errors[0]).not.toContain(field)
        expect(everythingTheHookGets).not.toContain(field)
      }
    }

    it('reports the refusal of a model nested in the data with the HttpError, without its data, as its cause', async () => {
      const hookErrors = captureServerErrorHookErrors()
      await request.get('/unrendered-response-data/conflict-with-model', 500)

      expect(hookErrors).toHaveLength(1)
      expect(hookErrors[0]).toBeInstanceOf(UnrenderedModelInResponse)
      expectConflictWithoutDataAsCause(hookErrors[0], 'conflictWithModel')
      expect(loggedErrors()[0]).toContain('[cause]: HttpStatusConflict')
    })

    it('reports the refusal of a model given as the data with the HttpError, without its data, as its cause', async () => {
      const hookErrors = captureServerErrorHookErrors()
      await request.get('/unrendered-response-data/conflict-with-model-as-data', 500)

      expect(hookErrors).toHaveLength(1)
      expect(hookErrors[0]).toBeInstanceOf(UnrenderedModelInResponse)
      expectConflictWithoutDataAsCause(hookErrors[0], 'conflictWithModelAsData')
    })

    it('reports the error a serializer in the data throws while rendering with the HttpError, without its data, as its cause', async () => {
      const hookErrors = captureServerErrorHookErrors()
      await request.get('/unrendered-response-data/conflict-with-model-in-serializer-output', 500)

      expect(hookErrors).toHaveLength(1)
      expect(hookErrors[0]).not.toBeInstanceOf(UnrenderedModelInResponse)
      expectConflictWithoutDataAsCause(hookErrors[0], 'conflictWithModelInSerializerOutput')
      expect(loggedErrors()[0]).toContain('[cause]: HttpStatusConflict')
    })

    it('never sends, logs or passes to server:error hooks the fields of a model nested in the data', async () => {
      await expectNoUserFields('/unrendered-response-data/conflict-with-model')
    })

    it('never sends, logs or passes to server:error hooks the fields of a model given as the data', async () => {
      await expectNoUserFields('/unrendered-response-data/conflict-with-model-as-data')
    })

    it('never sends, logs or passes to server:error hooks the fields of a model a serializer in the data renders', async () => {
      await expectNoUserFields('/unrendered-response-data/conflict-with-model-in-serializer-output')
    })

    it('gives the refusal from a success helper, which throws no error, no cause', async () => {
      const hookErrors = captureServerErrorHookErrors()
      await request.get('/unrendered-response-data/respond-with-model', 500)

      expect(hookErrors).toHaveLength(1)
      expect(hookErrors[0]).toBeInstanceOf(UnrenderedModelInResponse)
      expect(Object.hasOwn(hookErrors[0]!, 'cause')).toBe(false)
    })
  })
})
