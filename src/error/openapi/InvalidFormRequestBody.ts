import PsychicController from '../../controller/index.js'

/**
 * @internal
 *
 * Thrown at boot when the `@OpenAPI` `requestBody` of an action that takes a
 * form does not compile, as when it names a component the app does not declare.
 * Not exported: an application fixes the declaration rather than catching this.
 */
export default class InvalidFormRequestBody extends Error {
  constructor(
    private controllerClass: typeof PsychicController,
    private action: string,
    private openapiName: string,
    public override cause: unknown,
  ) {
    super()
  }

  public override get message() {
    return `
Invalid requestBody in the @OpenAPI decorator of '${this.action}' in
'${this.controllerClass.name}', which takes a form. Its schema does not compile:

  ${this.cause instanceof Error ? this.cause.message : String(this.cause)}

If it is a reference that cannot be resolved, declare that schema in the
components of the '${this.openapiName}' OpenAPI document in conf/app.ts, or
describe the body in place, with 'properties' or a '$serializer'.`
  }
}
