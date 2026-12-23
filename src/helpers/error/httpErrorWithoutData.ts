import HttpError from '../../error/http/index.js'

/**
 * @internal
 *
 * A copy of an `HttpError` without the data it carried, to report as the
 * `cause` of the error raised when that data cannot be sent: the refusal of
 * data holding a model no serializer rendered, or the error a serializer in
 * it throws while rendering. The data is what must not be logged or reach
 * `server:error` hooks, since it may hold the model's own fields; the rest
 * says where the data came from.
 *
 * The copy is a genuine `Error` (built by `Error` itself, so `util.inspect`
 * and error trackers treat it as one) with the original's prototype, so it
 * keeps its class (`constructor`, `name`, `instanceof`). It is given the
 * original's `status`, `message` and `stack` (which names the middleware or
 * action that threw it) as values read from the original, so a subclass
 * whose `status` or `message` getter reads its own fields still has them on
 * the copy, and reading them never throws. Nothing else is copied: not
 * `data`, nor any property an app's subclass or code added (e.g. a `cause`),
 * any of which could hold the model. The original is not changed.
 */
export default function httpErrorWithoutData(httpError: HttpError): HttpError {
  // `Error` builds the object, without running the class's constructor,
  // which would set `data` and anything else it records
  const copy = Reflect.construct(Error, [], httpError.constructor) as HttpError

  // own, non-enumerable properties, as `Error` defines `message` and
  // `stack`, so `util.inspect` prints the copy as it prints the original,
  // without its data
  for (const [property, value] of [
    ['status', httpError.status],
    ['message', httpError.message],
    ['stack', httpError.stack],
  ] as const) {
    Object.defineProperty(copy, property, { value, writable: true, enumerable: false, configurable: true })
  }

  return copy
}

/**
 * @internal
 *
 * Records a copy of the `HttpError` whose data a serializer failed to
 * render, without that data (see {@link httpErrorWithoutData}), as the
 * render error's `cause`, as `new Error(message, { cause })` would: an own,
 * non-enumerable property, which `util.inspect` prints as `[cause]` and
 * error trackers such as Sentry follow. The render error is still the error
 * reported, so its own type and stack are kept. It is the serializer's
 * error, so a `cause` it already has (its own, or one its class defines) is
 * left as it is, and nothing is attached to a thrown value that is not an
 * object or to an error that cannot take a new property (e.g. a frozen one).
 */
export function attachHttpErrorWithoutDataAsCause(renderError: unknown, httpError: HttpError) {
  if (typeof renderError !== 'object' || renderError === null) return
  if ('cause' in renderError || !Object.isExtensible(renderError)) return

  Object.defineProperty(renderError, 'cause', {
    value: httpErrorWithoutData(httpError),
    writable: true,
    enumerable: false,
    configurable: true,
  })
}
