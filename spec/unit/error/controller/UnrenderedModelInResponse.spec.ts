import { DreamApp } from '@rvoh/dream'
import UnrenderedModelInResponse from '../../../../src/error/controller/UnrenderedModelInResponse.js'
import User from '../../../../test-app/src/app/models/User.js'
import UserHolder from '../../../../test-app/src/app/view-models/UserHolder.js'

// Dream's renderSerializerBuilders describes the value it finds (its path,
// kind and class name) and specifies how; these examples cover what Psychic
// does with that description
describe('UnrenderedModelInResponse', () => {
  let user: User

  beforeEach(async () => {
    user = await User.create({ email: 'unrendered@error', password: 'howyadoin', name: 'fredo' })
  })

  it('names a class whose name esbuild gave a leading `_` as Dream names it, without the `_`', () => {
    // the class name esbuild gives some classes in a built app; vitest's own
    // transform gives no test-app class one
    class _HeldUser extends UserHolder {}

    const { unrendered } = DreamApp.system.renderSerializerBuilders({ holder: new _HeldUser(user) })
    if (!unrendered) throw new Error('expected the view model to be refused')
    const error = new UnrenderedModelInResponse({ unrendered })

    expect(error.message).toContain(
      'A response was given a view model, HeldUser, inside the response data at `holder`',
    )
    expect(error.message).toContain('value: HeldUser (a view model)\n')
    expect(error.message).not.toContain('_HeldUser')
  })
})
