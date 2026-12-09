import OpenapiAppRenderer from '../../../src/openapi-renderer/app.js'
import OpenapiPayloadValidator from '../../../src/openapi-renderer/helpers/OpenapiPayloadValidator.js'
import PsychicApp from '../../../src/psychic-app/index.js'
import { _testOnlyClearOpenapiCache } from '../../../src/psychic-app/openapi-cache.js'
import initializePsychicApp from '../../../test-app/src/cli/helpers/initializePsychicApp.js'

// PsychicApp.init renders each OpenAPI document but caches only its
// `components`, which is all request validation reads. Deciding whether a
// request body is `required: true` means compiling a validator for it, and the
// answer goes in the document's `paths`, so for the cache it would be wasted work.
describe('the OpenAPI cache PsychicApp.init builds', () => {
  async function rebuildCache(): Promise<PsychicApp> {
    Object.keys(PsychicApp.getOrFail().openapi).forEach(_testOnlyClearOpenapiCache)
    return await initializePsychicApp()
  }

  function spyOnRequiredRequestBodyCheck() {
    return vi.spyOn(OpenapiPayloadValidator.prototype, 'requestBodyRejectsEmptyObject')
  }

  it('is built without checking whether any request body is required', async () => {
    const requiredRequestBodyCheck = spyOnRequiredRequestBodyCheck()

    await rebuildCache()

    expect(requiredRequestBodyCheck).not.toHaveBeenCalled()
  })

  it('leaves that check to `psy sync`, which writes `required: true` on a required request body', () => {
    const requiredRequestBodyCheck = spyOnRequiredRequestBodyCheck()

    const written = OpenapiAppRenderer.toObject()

    expect(requiredRequestBodyCheck).toHaveBeenCalled()
    expect(written.default!.paths['/requestBodyOpenapiTest']!.post.requestBody.required).toBe(true)
  })

  it('has the same components as the document `psy sync` writes, for every document', async () => {
    const psychicApp = await rebuildCache()
    const written = OpenapiAppRenderer.toObject()

    for (const openapiName of Object.keys(psychicApp.openapi)) {
      expect(JSON.stringify(psychicApp.getOpenapiFileOrFail(openapiName)!.components)).toEqual(
        JSON.stringify(written[openapiName]!.components),
      )
    }
  })
})
