import type PsychicController from '../../controller/index.js'
import escapeAndTruncate from '../../helpers/escapeAndTruncate.js'
import { OpenapiValidateTarget } from '../../openapi-renderer/defaults.js'

// anyOf/oneOf report every branch's errors, and `allErrors` can report one per
// array element, so only the first few are listed in the message
const MAX_LISTED_ERRORS = 5

// a request's instance paths echo keys the client sent
const MAX_PATH_LENGTH = 120
const MAX_ERROR_MESSAGE_LENGTH = 200

const TARGET_DESCRIPTIONS: Record<OpenapiValidateTarget, string> = {
  requestBody: 'The request body sent to',
  query: 'The query sent to',
  headers: 'The headers sent to',
  responseBody: 'The response body sent by',
}

/**
 * @internal
 *
 * Thrown when a request's body, query or headers, or a response's body, does
 * not match the schema the endpoint's `@OpenAPI` decorator gives it in an
 * OpenAPI document. The router answers a request failure
 * (`OpenapiRequestValidationFailure`) with a 400 and a response failure
 * (`OpenapiResponseValidationFailure`) as a server error, a 500, both with an
 * empty body, so Psychic never sends the message; a response failure is
 * logged and passed to `server:error` hooks. Not exported.
 *
 * The message names the endpoint, the document and the first few errors by
 * path. It never includes the values that failed, which may be submitted data
 * or a response's data.
 */
export default class OpenapiValidationFailure extends Error {
  private controllerName: string
  private action: string
  private openapiName: string

  constructor(
    public errors: OpenapiValidationError[],
    public target: OpenapiValidateTarget,
    {
      controllerClass,
      action,
      openapiName,
    }: {
      controllerClass: typeof PsychicController
      action: string
      openapiName: string
    },
  ) {
    super()
    this.controllerName = controllerClass.name
    this.action = action
    this.openapiName = openapiName
  }

  public override get name() {
    return this.constructor.name
  }

  public override get message() {
    const lines = [
      `${TARGET_DESCRIPTIONS[this.target]} ${this.controllerName}#${this.action} does not match its schema in the "${this.openapiName}" OpenAPI document:`,
    ]

    for (const error of this.errors.slice(0, MAX_LISTED_ERRORS)) {
      const path = error.instancePath ? escapeAndTruncate(error.instancePath, MAX_PATH_LENGTH) : '(root)'
      lines.push(`  ${path} ${escapeAndTruncate(error.message, MAX_ERROR_MESSAGE_LENGTH)}`)
    }

    const unlisted = this.errors.length - MAX_LISTED_ERRORS
    if (unlisted > 0) lines.push(`  and ${unlisted} more`)

    return lines.join('\n')
  }
}

export type OpenapiValidationError = {
  instancePath: string
  schemaPath: string
  keyword: string
  message: string
  params?: Record<string, unknown>
}
