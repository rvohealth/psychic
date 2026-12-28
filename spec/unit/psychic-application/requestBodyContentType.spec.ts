import { OpenAPI, PsychicController } from '../../../src/package-exports/index.js'
import PsychicApp from '../../../src/psychic-app/index.js'
import ApplicationController from '../../../test-app/src/app/controllers/ApplicationController.js'
import psychicConfCb from '../../../test-app/src/conf/app.js'
import dreamCb from '../../../test-app/src/conf/dream.js'
import routesCb from '../../../test-app/src/conf/routes.js'
import processDynamicallyDefinedControllers from '../../helpers/processDynamicallyDefinedControllers.js'

describe('PsychicApp.init, the contentType of a routed action requestBody', () => {
  // the declarations are here, and not in the test-app, because an app that
  // holds one does not boot
  const init = async (controller: typeof PsychicController) => {
    processDynamicallyDefinedControllers(controller)

    // resolves to nothing: a failing expectation would print the app's keys
    await PsychicApp.init(async psy => {
      await psychicConfCb(psy)
      psy.set('routes', r => {
        routesCb(r)
        r.crud('post', 'content-type-test', controller, 'create')
      })
    }, dreamCb)
  }

  const controllerDeclaring = (contentType: unknown, openapiNames: string[]) => {
    class ContentTypeTestController extends ApplicationController {
      public static override get openapiNames() {
        return openapiNames as []
      }

      @OpenAPI({
        status: 204,
        requestBody: { contentType: contentType as 'application/json', type: 'object' },
      })
      public create() {}
    }
    return ContentTypeTestController
  }

  it.each<[string, unknown, string]>([
    ['a type Psychic does not parse', 'multipart/form-data', '"multipart/form-data"'],
    ['a shorthand', 'form', '"form"'],
    ['a list with one it does not', ['application/json', 'text/plain'], '"application/json", "text/plain"'],
    ['an empty list', [], 'an empty list'],
    ['null', null, 'null'],
  ])('refuses to boot with %s, naming the action and what to declare', async (_, contentType, declared) => {
    const error = await init(controllerDeclaring(contentType, ['default'])).catch((err: unknown) => err)

    expect(error).toBeInstanceOf(Error)
    const { message } = error as Error
    expect(message).toContain("decorator of 'create' in\n'ContentTypeTestController'")
    expect(message).toContain(declared)
    expect(message).toContain("contentType: 'application/x-www-form-urlencoded'")
  })

  it.each([[[]], [['notConfigured']]])(
    'refuses to boot when the controller is in no configured OpenAPI document (%j)',
    async openapiNames => {
      await expect(init(controllerDeclaring('multipart/form-data', openapiNames))).rejects.toThrow(
        'Invalid requestBody.contentType',
      )
    },
  )

  it.each([
    ['application/json'],
    ['application/x-www-form-urlencoded'],
    [['application/json', 'application/x-www-form-urlencoded']],
  ])('boots with %j', async contentType => {
    await expect(init(controllerDeclaring(contentType, []))).resolves.toBeUndefined()
  })

  // otherwise the first form sent there would get a 500
  it.each([
    ['in a document, validated', ['default'], true],
    ['in a document, not validated', ['default'], false],
    ['in no document', [], false],
  ])(
    'refuses to boot when a form body references a component the app does not declare (%s)',
    async (_, openapiNames, validated) => {
      class UnresolvedRefTestController extends ApplicationController {
        public static override get openapiNames() {
          return openapiNames as []
        }

        @OpenAPI({
          status: 204,
          validate: { all: validated },
          requestBody: {
            contentType: ['application/json', 'application/x-www-form-urlencoded'],
            $ref: 'components/schemas/DoesNotExist',
          },
        })
        public create() {}
      }

      const error = await init(UnresolvedRefTestController).catch((err: unknown) => err)

      expect(error).toBeInstanceOf(Error)
      const { message } = error as Error
      expect(message).toContain("decorator of 'create' in\n'UnresolvedRefTestController'")
      expect(message).toContain("can't resolve reference #/components/schemas/DoesNotExist")
      expect(message).toContain("components of the 'default' OpenAPI document")
    },
  )

  it('is refused by the types', () => {
    // @ts-expect-error — the ts-expect-error itself is the compile-time proof
    OpenAPI({ requestBody: { contentType: 'multipart/form-data', type: 'object' } })
    // @ts-expect-error — a list with a type Psychic does not take
    OpenAPI({ requestBody: { contentType: ['application/json', 'text/plain'], type: 'object' } })
    // @ts-expect-error — an empty list
    OpenAPI({ requestBody: { contentType: [], type: 'object' } })

    OpenAPI({ requestBody: { contentType: 'application/json', type: 'object' } })
    OpenAPI({
      requestBody: {
        contentType: ['application/json', 'application/x-www-form-urlencoded'],
        type: 'object',
      },
    })
  })
})
