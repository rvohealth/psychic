/**
 * @internal
 *
 * thrown at boot when `conf/app.ts` sets `refuseUndeclaredForms` to anything
 * but true or false. Refused rather than read as on or off: the app would go
 * on taking the forms it meant to refuse, with nothing to show why.
 */
export default class PsychicAppInvalidRefuseUndeclaredForms extends Error {
  constructor(private value: unknown) {
    super()
  }

  public override get message() {
    return `
Invalid value for psy.set('refuseUndeclaredForms', …) in conf/app.ts: it must be true or false, not ${typeof this.value}.

To answer a form with a 415 when the action it is sent to does not declare one:

  psy.set('refuseUndeclaredForms', true)

To let one action take a form, declare it in that action's @OpenAPI decorator:

  requestBody: { contentType: 'application/x-www-form-urlencoded', … }

To leave the setting off, set false, or remove the call.
    `
  }
}
