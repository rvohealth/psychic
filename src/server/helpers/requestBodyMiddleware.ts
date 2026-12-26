import Koa from 'koa'
import HttpStatusUnsupportedMediaType from '../../error/http/UnsupportedMediaType.js'
import { OpenapiRequestBodyContentType } from '../../openapi-renderer/endpoint.js'
import { ControllerActionRouteConfig } from '../../router/route-manager.js'
import { requestHasBody, requestIsForm, requestIsJson, requestWasDetectedAsJson } from './requestBodyType.js'

/**
 * @internal
 *
 * Parses the request body, after settling whether the controller action the
 * request is routed to takes one of its type. An action declares that with
 * the `contentType` of its `@OpenAPI` `requestBody`, and takes JSON when it
 * does not say.
 *
 * - A form sent to an action that declares one is parsed by `formParser`,
 *   whatever the app's `enableTypes` says.
 * - A form sent to any other action is refused with a 415 when
 *   `refuseUndeclaredForms` is on.
 * - JSON sent to an action that declares only a form is refused with a 415,
 *   since the declaration itself says so. When it is JSON only by the app's
 *   `detectJSON`, that is once `appParser` has asked it and read the body.
 * - Everything else goes to the app's own parser: a request with no body,
 *   multipart and raw text, and any request that a controller action will not
 *   be the first to handle, such as one for a Koa mount, a route given Koa
 *   middleware, or no route at all.
 *
 * The action is looked up here, before the app's own middleware runs. If that
 * middleware sends the request on to another action, what was settled for the
 * first one stands.
 */
export default function requestBodyMiddleware({
  appParser,
  formParser,
  refuseUndeclaredForms,
  controllerActionRouteFor,
}: {
  appParser: Koa.Middleware
  formParser: Koa.Middleware
  refuseUndeclaredForms: boolean
  controllerActionRouteFor: (ctx: Koa.Context) => ControllerActionRouteConfig | undefined
}): Koa.Middleware {
  return async function psychicRequestBody(ctx, next) {
    const isForm = requestIsForm(ctx)
    const route =
      (isForm || requestIsJson(ctx)) && requestHasBody(ctx) ? controllerActionRouteFor(ctx) : undefined

    if (route) {
      const contentTypes = declaredContentTypes(route)
      const declared = contentTypes.includes(
        isForm ? 'application/x-www-form-urlencoded' : 'application/json',
      )

      if (isForm && declared) {
        await formParser(ctx, next)
        return
      }

      if (!declared && (!isForm || refuseUndeclaredForms)) {
        refuse(ctx, contentTypes)
      }
    }

    await appParser(ctx, () => {
      if (requestWasDetectedAsJson(ctx) && requestHasBody(ctx)) {
        const detectedRoute = controllerActionRouteFor(ctx)
        const contentTypes = detectedRoute && declaredContentTypes(detectedRoute)
        if (contentTypes && !contentTypes.includes('application/json')) refuse(ctx, contentTypes)
      }

      return next()
    })
  }
}

function refuse(ctx: Koa.Context, contentTypes: readonly OpenapiRequestBodyContentType[]): never {
  ctx.set('Accept', contentTypes.join(', '))
  throw new HttpStatusUnsupportedMediaType(`This endpoint takes ${contentTypes.join(' or ')}.`)
}

function declaredContentTypes({
  controller,
  action,
}: ControllerActionRouteConfig): readonly OpenapiRequestBodyContentType[] {
  return controller.openapi?.[action]?.requestBodyContentTypes ?? ['application/json']
}
