import { inspect } from 'node:util'
import UnrenderedModelInResponse from '../../../../src/error/controller/UnrenderedModelInResponse.js'
import { DreamApp } from '@rvoh/dream'
import User from '../../../../test-app/src/app/models/User.js'

describe('UnrenderedModelInResponse', () => {
  let user: User

  beforeEach(async () => {
    user = await User.create({ email: 'unrendered@error', password: 'howyadoin', name: 'fredo' })
  })

  context('a path built from keys the response data was given', () => {
    function refusalFor(key: string) {
      const { unrendered } = DreamApp.system.renderSerializerBuilders({ byName: { [key]: user } })
      if (!unrendered) throw new Error('expected the model to be refused')
      return new UnrenderedModelInResponse({ unrendered })
    }

    it('truncates a long path in the message and the logged error', () => {
      const error = refusalFor('x'.repeat(5000))
      const truncatedPath = `byName.${'x'.repeat(113)}…`

      expect(error.message).toContain(`inside the response data at \`${truncatedPath}\``)
      expect(error.message).toContain(`path: ${truncatedPath}\n`)
      expect(error.message).not.toContain('x'.repeat(114))
      // the router logs the error with util.inspect, which includes its fields
      expect(inspect(error, { depth: 6 })).not.toContain('x'.repeat(114))
    })
  })

  it('leaves a short, plain path as it is', () => {
    const { unrendered } = DreamApp.system.renderSerializerBuilders({ results: [{ user }] })
    if (!unrendered) throw new Error('expected the model to be refused')
    const error = new UnrenderedModelInResponse({ unrendered })

    expect(error.message).toContain('inside the response data at `results[0].user`')
    expect(error.message).toContain('path: results[0].user\n')
  })
})
