import { OpenAPI } from '../../../../src/package-exports/index.js'
import { UndocumentedArrayFieldSerializer } from '../serializers/FormBodyTestSerializer.js'
import ApplicationController from './ApplicationController.js'

/**
 * Takes a form, and is in none of the app's OpenAPI documents, as a webhook
 * that no client of the app calls may be.
 */
export default class UndocumentedFormBodyTestsController extends ApplicationController {
  public static override get openapiNames() {
    return []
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
