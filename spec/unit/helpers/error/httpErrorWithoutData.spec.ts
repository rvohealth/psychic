import * as util from 'node:util'
import HttpStatusConflict from '../../../../src/error/http/Conflict.js'
import httpErrorWithoutData, {
  attachHttpErrorWithoutDataAsCause,
} from '../../../../src/helpers/error/httpErrorWithoutData.js'

// an app's own subclass whose status and message read what its constructor
// recorded, and which records more than the data
class ConflictOnEmail extends HttpStatusConflict {
  public email: string

  constructor(email: string) {
    super({ email })
    this.email = email
    this.cause = { email }
  }

  public override get status() {
    return this.email ? 409 : 400
  }

  public override get message() {
    return `conflict (${this.email.length} characters)`
  }
}

function throwConflict(data: unknown): HttpStatusConflict {
  return new HttpStatusConflict(data)
}

describe('httpErrorWithoutData', () => {
  const data = { user: { email: 'copied@nowhere', passwordDigest: 'a-password-digest' } }

  it('keeps the class, status, message and stack of the original', () => {
    const original = throwConflict(data)
    const copy = httpErrorWithoutData(original)

    expect(copy).toBeInstanceOf(HttpStatusConflict)
    expect(copy.constructor).toBe(HttpStatusConflict)
    expect(util.types.isNativeError(copy)).toBe(true)
    expect(copy.status).toEqual(409)
    expect(copy.message).toEqual('Http status 409 thrown')
    expect(copy.stack).toEqual(original.stack)
    expect(copy.stack).toContain('throwConflict')
  })

  it('carries none of the data, printing as the original does without it', () => {
    const original = throwConflict(data)
    const copy = httpErrorWithoutData(original)

    expect(Object.hasOwn(copy, 'data')).toBe(false)
    expect(copy.data).toBeUndefined()

    const printed = util.inspect(copy, { depth: null, showHidden: true })
    expect(printed).toContain('HttpStatusConflict')
    expect(printed).not.toContain('copied@nowhere')
    expect(printed).not.toContain('a-password-digest')
  })

  it('leaves the original unchanged', () => {
    const original = throwConflict(data)
    httpErrorWithoutData(original)

    expect(original.data).toBe(data)
    expect(Object.getOwnPropertyNames(original).sort()).toEqual(['data', 'stack'])
  })

  it('copies nothing a subclass records but its status, message and stack, read from the original', () => {
    const original = new ConflictOnEmail('copied@nowhere')
    const copy = httpErrorWithoutData(original)

    expect(copy).toBeInstanceOf(ConflictOnEmail)
    expect(copy.status).toEqual(409)
    expect(copy.message).toEqual('conflict (14 characters)')
    expect(Object.getOwnPropertyNames(copy).sort()).toEqual(['message', 'stack', 'status'])
    expect(util.inspect(copy, { depth: null, showHidden: true })).not.toContain('copied@nowhere')
  })
})

describe('attachHttpErrorWithoutDataAsCause', () => {
  it('attaches a copy without the data as a non-enumerable cause', () => {
    const renderError = new Error('render failed')
    attachHttpErrorWithoutDataAsCause(renderError, throwConflict({ email: 'copied@nowhere' }))

    expect(renderError.cause).toBeInstanceOf(HttpStatusConflict)
    expect(Object.hasOwn(renderError.cause as object, 'data')).toBe(false)
    expect(Object.getOwnPropertyDescriptor(renderError, 'cause')!.enumerable).toBe(false)
  })

  it('keeps a cause the render error already has', () => {
    const renderError = new Error('render failed', { cause: 'its own cause' })
    attachHttpErrorWithoutDataAsCause(renderError, throwConflict({}))
    expect(renderError.cause).toEqual('its own cause')
  })

  it('leaves a frozen render error and a thrown non-object as they are', () => {
    const frozen = Object.freeze(new Error('render failed'))
    expect(() => attachHttpErrorWithoutDataAsCause(frozen, throwConflict({}))).not.toThrow()
    expect(frozen.cause).toBeUndefined()

    expect(() => attachHttpErrorWithoutDataAsCause('a string', throwConflict({}))).not.toThrow()
    expect(() => attachHttpErrorWithoutDataAsCause(null, throwConflict({}))).not.toThrow()
  })
})
