import OpenapiAppRenderer from '../../../src/openapi-renderer/app.js'
import OpenapiPayloadValidator from '../../../src/openapi-renderer/helpers/OpenapiPayloadValidator.js'
import PsychicApp from '../../../src/psychic-app/index.js'
import { _testOnlyClearOpenapiCache } from '../../../src/psychic-app/openapi-cache.js'
import initializePsychicApp from '../../../test-app/src/cli/helpers/initializePsychicApp.js'

describe('the OpenAPI cache PsychicApp.init builds', () => {
  async function rebuildCache(): Promise<PsychicApp> {
    Object.keys(PsychicApp.getOrFail().openapi).forEach(_testOnlyClearOpenapiCache)
    return await initializePsychicApp()
  }

  it('skips marking required request bodies, which the written document still marks', async () => {
    const requestBodyRejectsEmptyObject = vi.spyOn(
      OpenapiPayloadValidator.prototype,
      'requestBodyRejectsEmptyObject',
    )

    await rebuildCache()
    expect(requestBodyRejectsEmptyObject).not.toHaveBeenCalled()

    const written = OpenapiAppRenderer.toObject()
    expect(requestBodyRejectsEmptyObject).toHaveBeenCalled()
    expect(written.default!.paths['/requestBodyOpenapiTest']!.post.requestBody.required).toBe(true)
  })

  it('holds the same components as the written document, for every document', async () => {
    const psychicApp = await rebuildCache()
    const written = OpenapiAppRenderer.toObject()

    for (const openapiName of Object.keys(psychicApp.openapi)) {
      expect(JSON.stringify(psychicApp.getOpenapiFileOrFail(openapiName)!.components)).toEqual(
        JSON.stringify(written[openapiName]!.components),
      )
    }
  })
})
