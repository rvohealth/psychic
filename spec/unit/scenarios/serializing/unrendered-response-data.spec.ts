import { specRequest as request } from '@rvoh/psychic-spec-helpers'
import { MockInstance } from 'vitest'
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

    it('is rendered in the data of an error helper', async () => {
      const res = await request.get('/unrendered-response-data/nested-serializer-builder-in-conflict', 409)
      expect(res.body).toEqual({
        conflict: { reason: 'taken', user: { id: user.id, howyadoin: 'howyadoin' } },
      })
    })
  })

  context('plain data holding dates and times', () => {
    it('is sent unchanged', async () => {
      const res = await request.get('/unrendered-response-data/dates-and-times', 200)
      expect(res.body).toEqual({
        times: [{ at: '2026-12-16T10:11:12.000000Z', on: '2026-12-16', clock: '10:11:12.000000' }],
      })
      expect(loggedErrors()).toHaveLength(0)
    })
  })

  context('a Dream model in the output of a serializer', () => {
    it('is refused when a serializer builder given as the data renders it', async () => {
      const res = await request.get('/unrendered-response-data/model-in-serializer-output', 500)
      expect(res.body).toEqual({})
      expect(res.text).not.toContain(user.email)
      expectLoggedRefusal('action: modelInSerializerOutput', 'path: user', 'value: User (a Dream model)')
    })

    it('is refused when a nested serializer builder renders it', async () => {
      const res = await request.get('/unrendered-response-data/model-in-nested-serializer-output', 500)
      expect(res.body).toEqual({})
      expectLoggedRefusal('action: modelInNestedSerializerOutput', 'path: holder.user')
    })

    it('is refused when the default serializer of a view model given as the data renders it', async () => {
      const res = await request.get('/unrendered-response-data/model-in-view-model-serializer-output', 500)
      expect(res.body).toEqual({})
      expectLoggedRefusal('action: modelInViewModelSerializerOutput', 'path: [0].user')
    })

    it('is refused when the serializer the endpoint’s @OpenAPI decorator names renders it', async () => {
      const res = await request.get('/unrendered-response-data/model-in-declared-serializer-output', 500)
      expect(res.body).toEqual({})
      expectLoggedRefusal(
        'action: modelInDeclaredSerializerOutput',
        'path: user',
        "serializer the endpoint's @OpenAPI decorator names: ViewModels/UserHolderSerializer",
      )
    })
  })

  context('a Dream model held by a class instance', () => {
    it('is refused, naming the path through the instance', async () => {
      const res = await request.get('/unrendered-response-data/model-in-class-instance', 500)
      expect(res.body).toEqual({})
      expect(res.text).not.toContain(user.email)
      expectLoggedRefusal('action: modelInClassInstance', 'path: result.user', 'value: User (a Dream model)')
    })

    it('is refused as the data of an error helper', async () => {
      const res = await request.get('/unrendered-response-data/model-in-class-instance-in-conflict', 500)
      expect(res.body).toEqual({})
      expectLoggedRefusal('action: modelInClassInstanceInConflict', 'path: user')
    })
  })
})
