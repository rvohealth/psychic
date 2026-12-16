import { inspect } from 'node:util'
import UnrenderedModelInResponse from '../../../../src/error/controller/UnrenderedModelInResponse.js'
import renderSerializerBuilders from '../../../../src/helpers/renderSerializerBuilders.js'
import User from '../../../../test-app/src/app/models/User.js'

describe('UnrenderedModelInResponse', () => {
  let user: User

  beforeEach(async () => {
    user = await User.create({ email: 'unrendered@error', password: 'howyadoin', name: 'fredo' })
  })

  context('a path built from keys the response data was given', () => {
    function refusalFor(key: string) {
      const { unrendered } = renderSerializerBuilders({ byName: { [key]: user } })
      if (!unrendered) throw new Error('expected the model to be refused')
      return new UnrenderedModelInResponse({ unrendered })
    }

    it('escapes control characters and line separators in the message and the logged error', () => {
      const error = refusalFor('a\u009b31m\u2028line')
      const escapedPath = 'byName["a\\u009b31m\\u2028line"]'

      expect(error.message).toContain(`inside the response data at \`${escapedPath}\``)
      expect(error.message).toContain(`path: ${escapedPath}\n`)

      // the router logs the error with util.inspect, which includes its fields
      const logged = inspect(error, { depth: 6 })
      expect(logged).not.toMatch(/[\u0080-\u009f\u2028\u2029]/)
    })

    it('escapes bidirectional text controls in the message and the logged error', () => {
      const error = refusalFor('a\u202eevil')
      const escapedPath = 'byName["a\\u202eevil"]'

      expect(error.message).toContain(`inside the response data at \`${escapedPath}\``)
      expect(error.message).toContain(`path: ${escapedPath}\n`)
      expect(inspect(error, { depth: 6 })).not.toContain('\u202e')
    })

    it('escapes, then truncates, a long key holding controls, separators and bidi overrides', () => {
      const error = refusalFor('a\u009b31m\u2028\u202eevil' + 'x'.repeat(5000))
      const escapedStart = 'byName["a\\u009b31m\\u2028\\u202eevil'
      const truncatedPath = `${escapedStart}${'x'.repeat(120 - escapedStart.length)}…`

      expect(error.message).toContain(`path: ${truncatedPath}\n`)
      const logged = inspect(error, { depth: 6 })
      expect(logged).not.toMatch(/[\u0080-\u009f\u2028\u2029\u202e]/)
      expect(logged).not.toContain('x'.repeat(120))
    })

    it('truncates a long path in the message and the logged error', () => {
      const error = refusalFor('x'.repeat(5000))
      const truncatedPath = `byName.${'x'.repeat(113)}…`

      expect(error.message).toContain(`inside the response data at \`${truncatedPath}\``)
      expect(error.message).toContain(`path: ${truncatedPath}\n`)
      expect(error.message).not.toContain('x'.repeat(114))
      expect(inspect(error, { depth: 6 })).not.toContain('x'.repeat(114))
    })
  })

  it('leaves a short, plain path as it is', () => {
    const { unrendered } = renderSerializerBuilders({ results: [{ user }] })
    if (!unrendered) throw new Error('expected the model to be refused')
    const error = new UnrenderedModelInResponse({ unrendered })

    expect(error.message).toContain('inside the response data at `results[0].user`')
    expect(error.message).toContain('path: results[0].user\n')
  })
})
