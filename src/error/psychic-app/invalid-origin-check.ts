/**
 * @internal
 *
 * thrown at boot when `conf/app.ts` sets `originCheck` to a value Psychic
 * does not define. Refused rather than read as on or off: the app would run
 * unprotected, or refuse a request it meant to exempt, with nothing to show
 * why.
 */
export default class PsychicAppInvalidOriginCheck extends Error {
  constructor(private problem: string) {
    super()
  }

  public override get message() {
    return `
Invalid value for psy.set('originCheck', …) in conf/app.ts: ${this.problem}.

To turn the check on:

  psy.set('originCheck', true)

To turn it on, and let a request it would refuse through:

  psy.set('originCheck', {
    exempt: ctx => ctx.method === 'POST' && ctx.path === '/auth/apple/callback',
  })

To leave it off, set false, or remove the call.
    `
  }
}
