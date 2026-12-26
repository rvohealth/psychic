import Koa from 'koa'
import { ServerHttp2Stream } from 'node:http2'
import PsychicApp, { type BodyParserOptions } from '../../psychic-app/index.js'

// requests whose body the app's own detectJSON said to read as JSON
const requestsDetectedAsJson = new WeakSet<Koa.Context>()

/**
 * @internal
 *
 * The content types that are a form: the standard one, and those the app adds
 * with `extendTypes`.
 */
export function formTypes(): string[] {
  return ['application/x-www-form-urlencoded', ...extendedTypes('form')]
}

/**
 * @internal
 *
 * Whether a request's `Content-Type` is one of the {@link formTypes}, whether
 * or not `enableTypes` has the app's body parser read them.
 */
export function requestIsForm(ctx: Koa.Context): boolean {
  return contentTypeIs(ctx, formTypes())
}

/**
 * @internal
 *
 * Whether a request's `Content-Type` is JSON, or a type the app has its body
 * parser read as JSON. `application/csp-report` is the one type the body
 * parser reads as JSON by default whose name does not say so. A body that only
 * the app's `detectJSON` takes for JSON is not known here (see
 * {@link requestWasDetectedAsJson}).
 */
export function requestIsJson(ctx: Koa.Context): boolean {
  return contentTypeIs(ctx, ['application/json', '+json', 'application/csp-report', ...extendedTypes('json')])
}

/**
 * @internal
 *
 * Has the app's own `detectJSON`, if it set one, leave its answer for
 * {@link requestWasDetectedAsJson}. The answer is taken when the body parser
 * asks, rather than by asking again, so the app's function runs once for a
 * request, only for one the parser reads, and an error it throws still reaches
 * the parser and the app's `onError`.
 */
export function recordDetectedJson(options: BodyParserOptions): BodyParserOptions {
  const { detectJSON } = options
  if (!detectJSON) return options

  return {
    ...options,
    detectJSON(ctx: Koa.Context) {
      const detected = detectJSON(ctx)
      if (detected) requestsDetectedAsJson.add(ctx)
      return detected
    },
  }
}

/**
 * @internal
 *
 * Whether the app's `detectJSON` had the body parser read this request's body
 * as JSON. Known once the parser has run.
 */
export function requestWasDetectedAsJson(ctx: Koa.Context): boolean {
  return requestsDetectedAsJson.has(ctx)
}

/**
 * @internal
 *
 * Whether a request was sent with a body. Over HTTP/1, one with neither header
 * has none; HTTP/2 sends a body without either, and ends the stream with the
 * headers when there is none.
 */
export function requestHasBody(ctx: Koa.Context): boolean {
  const contentLength = ctx.get('Content-Length')
  if (contentLength) return Number(contentLength) !== 0

  const { stream } = ctx.req as { stream?: ServerHttp2Stream }
  return ctx.get('Transfer-Encoding') !== '' || stream?.endAfterHeaders === false
}

function extendedTypes(type: 'form' | 'json'): string[] {
  return PsychicApp.getOrFail().jsonOptions?.extendTypes?.[type] ?? []
}

/**
 * The type is compared without its parameters as well as by Koa's `is`, which
 * matches patterns such as `+json`, but says no to a header it cannot parse.
 * The body parser is more lenient: it reads a form whose type ends in a stray
 * `;`, which a page on any site can send.
 */
function contentTypeIs(ctx: Koa.Context, types: string[]): boolean {
  const type = ctx.get('Content-Type').split(';')[0]!.trim().toLowerCase()
  return types.includes(type) || !!ctx.request.is(types)
}
