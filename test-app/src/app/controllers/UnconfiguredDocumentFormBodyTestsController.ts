import { OpenAPI } from '../../../../src/package-exports/index.js'
import { UndocumentedArrayFieldSerializer } from '../serializers/FormBodyTestSerializer.js'
import ApplicationController from './ApplicationController.js'

/**
 * Takes a form, and names an OpenAPI document that the app does not configure.
 */
export default class UnconfiguredDocumentFormBodyTestsController extends ApplicationController {
  public static override get openapiNames() {
    return ['not-configured'] as unknown as []
  }

  @OpenAPI({
    status: 200,
    requestBody: {
      contentType: 'application/x-www-form-urlencoded',
      $serializer: UndocumentedArrayFieldSerializer,
    },
  })
  public form() {
    this.ok({ params: this.params })
  }
}
