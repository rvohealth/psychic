import cors from '@koa/cors'
import Koa from 'koa'
import HttpStatusForbidden from '../../error/http/Forbidden.js'
import { PsychicOriginCheckOptions } from '../../psychic-app/index.js'

const METHODS_NOT_CHECKED = ['GET', 'HEAD', 'OPTIONS']

const REFUSAL = "Refused by the origin check: this request came from an origin the app doesn't trust."

/**
 * @internal
 *
 * The check `psy.set('originCheck', …)` turns on (see
 * `PsychicApp#originCheck` for what it covers): refuses, with a 403, a
 * request that could change state and that a browser sent from an origin the
 * app does not trust. SameSite cookies do not stop such a request when it
 * comes from another host of the same site, and CORS only decides whether the
 * sending page may read the answer.
 *
 * Mounted just before the body parser, so a refused request's body is never
 * parsed.
 *
 * The order of the rules is that of Go's `http.CrossOriginProtection`. The
 * app's `exempt` function comes last, so it is called only for a request
 * about to be refused, and only `true` lets one through: a promise, or any
 * other truthy value, does not.
 */
export default function originCheckMiddleware({
  originCheck,
  corsOptions,
}: {
  originCheck: true | PsychicOriginCheckOptions
  corsOptions: cors.Options | undefined
}): Koa.Middleware {
  const exempt = originCheck === true ? undefined : originCheck.exempt

  return async function psychicOriginCheck(ctx, next) {
    if (
      METHODS_NOT_CHECKED.includes(ctx.method) ||
      isFromOwnHostOrNoBrowser(ctx) ||
      (await isFromTrustedOrigin(ctx, corsOptions)) ||
      exempt?.(ctx) === true
    ) {
      await next()
      return
    }

    throw new HttpStatusForbidden(REFUSAL)
  }
}

/**
 * `Sec-Fetch-Site` is the browser's own account of where a request came from,
 * so when it is there it settles this. It has to be read before `Origin`: a
 * page of the app's own with `Referrer-Policy: no-referrer` sends
 * `Origin: null` with `Sec-Fetch-Site: same-origin`.
 *
 * Without it (an old browser, or plain http to a host other than localhost),
 * `Origin` settles it. Browsers send `Origin` with every request checked
 * here, so a request with neither header is not from a browser, and carries
 * no one's cookies without their knowledge. Only the hosts are compared, not
 * the schemes: behind a proxy that ends TLS, Koa takes the app's own https
 * pages for http.
 */
function isFromOwnHostOrNoBrowser(ctx: Koa.Context): boolean {
  const fetchSite = ctx.get('Sec-Fetch-Site')
  if (fetchSite) return fetchSite === 'same-origin' || fetchSite === 'none'

  const origin = ctx.get('Origin')
  if (!origin) return true

  return URL.parse(origin)?.host === ctx.host
}

/**
 * Whether the app's CORS origin (a string, an array or a function) answers
 * for the request's origin.
 *
 * The `Access-Control-Allow-Origin` header @koa/cors has already written is
 * no proof of that: with credentials on, it writes the caller's own origin in
 * place of `'*'`, so the setting itself is read. No origin, or `'*'`, allows
 * reading from anywhere but names no origin as the app's, so it trusts none.
 * `null` is what any sandboxed page sends, so it is never trusted.
 */
async function isFromTrustedOrigin(
  ctx: Koa.Context,
  corsOptions: cors.Options | undefined,
): Promise<boolean> {
  const requestOrigin = ctx.get('Origin')
  if (!requestOrigin || requestOrigin === 'null' || requestOrigin === '*') return false

  const corsOrigin = corsOptions?.origin
  // @koa/cors's types leave out an array, though apps pass one
  const trusted = (typeof corsOrigin === 'function' ? await corsOrigin(ctx) : corsOrigin) as
    | string
    | string[]
    | undefined

  return Array.isArray(trusted) ? trusted.includes(requestOrigin) : trusted === requestOrigin
}
