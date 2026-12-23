import { DreamApp } from '@rvoh/dream'
import Koa from 'koa'
import * as util from 'node:util'
import UnrenderedModelInResponse from '../../error/controller/UnrenderedModelInResponse.js'
import HttpError from '../../error/http/index.js'
import EnvInternal from '../../helpers/EnvInternal.js'
import errorIsDeliberateHttpError, {
  errorIsDeliberateKoaHttpError,
  setKoaHttpErrorHeaders,
} from '../../helpers/error/errorIsDeliberateHttpError.js'
import errorIsFromBodyParser, {
  errorIsBodyDecompressionFailure,
} from '../../helpers/error/errorIsFromBodyParser.js'
import errorIsRethrownHookError from '../../helpers/error/errorIsRethrownHookError.js'
import errorKoaCanHandle from '../../helpers/error/errorKoaCanHandle.js'
import httpErrorHasBody from '../../helpers/error/httpErrorHasBody.js'
import httpErrorWithoutData, {
  attachHttpErrorWithoutDataAsCause,
} from '../../helpers/error/httpErrorWithoutData.js'
import toJson from '../../helpers/toJson.js'
import PsychicApp from '../../psychic-app/index.js'

export const ERROR_LOGGING_DEPTH = 6

/**
 * @internal
 *
 * The outermost middleware psychic mounts. Everything mounted after it —
 * secure default headers, etag, cors, the body parser, `psy.use` middleware,
 * after-routes mounts, and the router itself — runs inside `await next()`,
 * so any error those layers throw (and the router doesn't catch) lands here
 * instead of falling through to Koa's default handler.
 *
 * Some errors already name their response. The boundary renders their
 * status as a handled response, without logging them as server errors or
 * involving `server:error` hooks:
 *
 * - deliberate http errors: a psychic `HttpError` other than 500 (e.g. one
 *   thrown from custom middleware), or a Koa `ctx.throw` with a 4xx or
 *   501–510 status, with the headers passed to it (see
 *   `errorIsDeliberateHttpError`; the router answers these the same way for
 *   a controller action)
 * - the body parser's own 4xx errors, e.g. a 400 for malformed JSON or a 413
 *   for a body over the size limit (see `errorIsFromBodyParser`), and its
 *   failure to decompress a body that is not valid gzip, deflate or br data,
 *   answered with a 400 (see `errorIsBodyDecompressionFailure`)
 *
 * When such an error's data cannot be sent, because it holds a model no
 * serializer rendered or a serializer in it throws while rendering, the
 * refusal or the render's error is answered as a server error instead, with
 * a copy of the original error, without its data, as its `cause` (see
 * `httpErrorWithoutData`), so the log and the hooks show what was thrown and
 * where, but not the data the refusal keeps out of them.
 *
 * Anything else is a genuine server error, including a 500 and another
 * library's error that merely carries a 4xx or 5xx `status`: it is logged,
 * given a default response of 500 with an empty body, whatever status or
 * data the error carries (the router gives a server error from a controller
 * action the same default), and escalated to `server:error` hooks, which
 * may reshape the response. When the hooks set no response, the default is
 * sent. A server error's data, e.g. an `HttpStatusInternalServerError`'s,
 * is logged with it but never sent to the client.
 *
 * That holds for an error thrown on a request whose controller action's
 * server error the router has already answered, e.g. by middleware around
 * the router after `await next()`. The router itself throws only one error
 * after answering a server error: in development and test, a failing
 * `server:error` hook's (see `errorIsRethrownHookError`), which the boundary
 * passes through to Koa untouched, so the hooks never run a second time for
 * it.
 */
export default function errorBoundaryMiddleware(): Koa.Middleware {
  return async function psychicErrorBoundary(ctx, next) {
    try {
      await next()
    } catch (error) {
      let err = error as Error

      // a failing server:error hook's error, which the router re-threw in
      // development and test after answering a controller action's server
      // error; let it reach Koa unchanged
      if (errorIsRethrownHookError(err)) throw err

      // once headers are out, the response can no longer be shaped; Koa's
      // ctx.onerror knows how to clean up the socket, and the app-level
      // 'error' listener registered by PsychicServer will log it. It is
      // handed an error it can mark as `headerSent` (not a frozen one)
      if (ctx.headerSent) throw errorKoaCanHandle(err)

      // Koa sends the answer written below, deliberate or not: middleware
      // that opted out of Koa's response (`ctx.respond = false`) and failed
      // before sending anything has given that response up
      ctx.respond = true

      // a body that fails to decompress is the client's fault, though the
      // error zlib throws for it carries no status
      const status = statusFromError(err) ?? (errorIsBodyDecompressionFailure(err) ? 400 : null)

      if (
        status !== null &&
        (errorIsDeliberateHttpError(err) || (status < 500 && errorIsFromBodyParser(err)))
      ) {
        // deliberate http errors and the body parser's own 4xx errors are a
        // handled response, not a server error; server:error hooks are never
        // called for them. Data holding a model or view model is not sent,
        // and a serializer that fails to render cannot be: the refusal, or
        // the render's error, is answered below as a server error instead,
        // with the http error, without its data, as its `cause`, so the log
        // and the hooks show what the middleware threw
        let handledBody: string | UnrenderedModelInResponse | null
        try {
          handledBody = handledErrorBody(err)
        } catch (renderError) {
          handledBody = null
          if (err instanceof HttpError) attachHttpErrorWithoutDataAsCause(renderError, err)
          err = renderError as Error
        }

        if (handledBody instanceof UnrenderedModelInResponse) {
          err = handledBody
        } else if (handledBody !== null) {
          if (errorIsDeliberateKoaHttpError(err)) setKoaHttpErrorHeaders(ctx, err)
          ctx.status = status
          if (handledBody !== '') ctx.type = 'json'
          ctx.body = handledBody
          return
        }
      }

      PsychicApp.logWithLevel('error', util.inspect(err, { depth: ERROR_LOGGING_DEPTH }))

      // default server-error response, whatever status or data the error
      // carries (a server error's data is never sent); server:error hooks
      // may reshape it
      ctx.status = 500
      ctx.body = ''

      try {
        for (const hook of PsychicApp.getOrFail().specialHooks.serverError) {
          await hook(err, ctx)
        }
      } catch (hookError) {
        if (EnvInternal.isDevelopmentOrTest) {
          // mirror the router's deliberate dev/test behavior for throwing
          // server:error hooks: surface the hook error so specs can see it,
          // as an error Koa's default error handler can respond to
          throw errorKoaCanHandle(hookError)
        } else {
          PsychicApp.logWithLevel(
            'error',
            `
              Something went wrong while attempting to call your custom server:error hooks.
              Psychic will rescue errors thrown here to prevent the server from crashing.
              The error thrown is:
            `,
          )
          PsychicApp.logWithLevel('error', hookError)
        }
      }
    }
  }
}

/**
 * @internal
 *
 * Extracts an http response status from an error when the error names one:
 * psychic `HttpError` subclasses, Koa `ctx.throw`/http-errors errors, and
 * most body-parser failures carry a numeric `status`. The body parser's
 * failure to decompress a request body carries none; the boundary answers it
 * with a 400 (see `errorIsBodyDecompressionFailure`). Guarded property access
 * because the base `HttpError#status` getter throws.
 */
function statusFromError(err: unknown): number | null {
  try {
    const status = (err as { status?: unknown } | null)?.status
    if (typeof status === 'number' && status >= 400 && status <= 599) return status
    return null
  } catch {
    return null
  }
}

/**
 * @internal
 *
 * Builds the response body for an error the boundary answers as a handled
 * response (a deliberate http error, or the body parser's own 4xx error): an
 * `HttpError`'s data as JSON, as a controller action sends it, so a string
 * is JSON-encoded, never sent as text or HTML, and `0`, `false` and `''` are
 * sent too; serializer builders, the data itself or nested inside plain
 * objects and arrays, are rendered by Dream's `renderSerializerBuilders`,
 * without serializer passthrough, since there is no controller here. When
 * the data is a Dream model or view model, or holds one nested inside plain
 * objects and arrays, nothing is sent: an `UnrenderedModelInResponse`, with
 * a copy of the error, without its data, as its `cause`, is returned (not
 * thrown, since the boundary is already handling an error), for the boundary
 * to answer as a server error. The body is empty (`''`) for an `HttpError`
 * without data (`undefined` or `null`, see `httpErrorHasBody`)
 * and for any other error; it is never a `null` body, which Koa would answer
 * with a 204. Never used for a server error, whose data is never sent.
 */
function handledErrorBody(err: Error): string | UnrenderedModelInResponse {
  if (!(err instanceof HttpError && httpErrorHasBody(err))) return ''

  const { data, unrendered } = DreamApp.system.renderSerializerBuilders(err.data)
  if (unrendered) return new UnrenderedModelInResponse({ unrendered, cause: httpErrorWithoutData(err) })
  return toJson(data)
}
