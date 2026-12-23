import { DreamApp } from '@rvoh/dream'
import type PsychicController from '../../controller/index.js'

// the model or view model that Dream's renderSerializerBuilders found in the
// data a response was given, described as Dream describes it: its path
// (escaped and bounded in length by Dream), its kind and its class name (by
// Dream's one rule, e.g. without esbuild's leading `_`), so this error and
// Dream's own name the value in the same words
type UnrenderedResponseValue = NonNullable<
  ReturnType<typeof DreamApp.system.renderSerializerBuilders>['unrendered']
>

/**
 * @internal
 *
 * Thrown when the data a response is given is, or holds nested inside plain
 * objects and arrays, a Dream model or view model that was not rendered by a
 * serializer, e.g. `this.ok({ user })`, as Dream's `renderSerializerBuilders`
 * finds it. The response is not sent: it is answered as a server error, a
 * 500 with an empty body. Thrown by every controller helper that sends data (success
 * helpers, `respond()`, `nonAuthoritativeInformation()`, the error helpers
 * and a paginated envelope's keys other than `results`); built, not thrown,
 * by the error boundary for an `HttpError` thrown from middleware, which has
 * no controller. Not exported: it signals a mistake in the app's code, which
 * no working application throws or catches.
 */
export default class UnrenderedModelInResponse extends Error {
  // only names are kept, never the value itself: the error is logged, and
  // the value's own fields are what must not be sent or logged
  private path: string
  private kind: UnrenderedResponseValue['kind']
  private className: string
  private controllerName: string | undefined
  private action: string | undefined
  private declaredSerializerNames: string[]

  constructor({
    unrendered,
    controllerClass,
    action,
    declaredSerializerNames = [],
    cause,
  }: {
    unrendered: UnrenderedResponseValue
    controllerClass?: typeof PsychicController
    action?: string
    declaredSerializerNames?: string[]
    // a copy, without its data, of the error whose data held the value, e.g.
    // the HttpError middleware threw (see httpErrorWithoutData), so the
    // report names where the data came from but never holds the value. Left
    // off, the error has no `cause` at all, rather than an undefined one
    cause?: unknown
  }) {
    super(undefined, cause === undefined ? undefined : { cause })
    this.path = unrendered.path
    this.kind = unrendered.kind
    this.className = unrendered.className
    this.controllerName = controllerClass?.name
    this.action = action
    this.declaredSerializerNames = declaredSerializerNames
  }

  public override get message() {
    const { kind, className } = this
    const where = this.path ? `inside the response data at \`${this.path}\`` : 'as the response data'

    const lines = [
      `A response was given ${kind}, ${className}, ${where}, which was not`,
      `rendered by a serializer. Psychic does not send a model or view model`,
      `it has not rendered.`,
      '',
    ]
    if (this.controllerName) lines.push(`controller: ${this.controllerName}`)
    if (this.action) lines.push(`action: ${this.action}`)
    lines.push(`path: ${this.path || '(root)'}`)
    lines.push(`value: ${className} (${kind})`)
    if (this.declaredSerializerNames.length) {
      lines.push(
        `serializer the endpoint's @OpenAPI decorator names: ${this.declaredSerializerNames.join(', ')}`,
      )
    }

    lines.push(
      '',
      'Render it with a serializer instead: pass its serializer builder in its',
      'place (e.g. `{ user: UserSerializer(user) }`), which psychic renders, or',
      'pass all of the data to a serializer that renders it, e.g.',
      '`this.ok(MyEnvelopeSerializer({ status, results }))`.',
    )

    return `\n${lines.join('\n')}\n`
  }
}
