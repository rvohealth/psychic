import PsychicController from '../../controller/index.js'

/**
 * @internal
 *
 * Thrown at boot when an action's `@OpenAPI` `requestBody.contentType` is not
 * one Psychic can parse. Not exported: an application fixes the declaration
 * rather than catching this.
 */
export default class InvalidRequestBodyContentType extends Error {
  constructor(
    private controllerClass: typeof PsychicController,
    private action: string,
    private contentTypes: readonly unknown[],
  ) {
    super()
  }

  public override get message() {
    const declared = this.contentTypes.length
      ? this.contentTypes.map(contentType => JSON.stringify(contentType) ?? String(contentType)).join(', ')
      : 'an empty list'

    return `
Invalid requestBody.contentType in the @OpenAPI decorator of '${this.action}' in
'${this.controllerClass.name}': ${declared}.

For an endpoint that takes JSON, leave contentType out, or declare:

  contentType: 'application/json'

For an endpoint that takes a form:

  contentType: 'application/x-www-form-urlencoded'

For an endpoint that takes either:

  contentType: ['application/json', 'application/x-www-form-urlencoded']

Psychic does not parse any other type. To take one, such as a multipart upload,
declare no contentType, and read the request yourself.`
  }
}
