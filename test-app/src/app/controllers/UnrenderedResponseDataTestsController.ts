import { CalendarDate, ClockTime, DateTime } from '@rvoh/dream'
import { OpenAPI } from '../../../../src/package-exports/index.js'
import User from '../models/User.js'
import HelloSerializer from '../serializers/Circular/HelloSerializer.js'
import { UserConflictSerializer } from '../serializers/UserSerializer.js'
import UserHolderSerializer from '../serializers/ViewModels/UserHolderSerializer.js'
import MyViewModel from '../view-models/MyViewModel.js'
import UserHolder from '../view-models/UserHolder.js'
import ApplicationController from './ApplicationController.js'

// a class instance that is neither a model nor a view model, and has no
// toJSON, so JSON-encoding it sends its own enumerable keys
class UserResult {
  constructor(public user: User) {}
}

// used by spec/unit/scenarios/serializing/unrendered-response-data.spec.ts and
// spec/unit/scenarios/pagination.spec.ts: plain response data holding a model,
// a view model or a serializer builder, a serializer whose output holds a
// model, and a class instance holding a model
export default class UnrenderedResponseDataTestsController extends ApplicationController {
  @OpenAPI(HelloSerializer, { status: 200 })
  public async modelUnderDeclaredSerializer() {
    this.ok({ world: null, user: await User.firstOrFail() })
  }

  public async modelInResults() {
    this.ok({ status: 'ok', results: [await User.firstOrFail()] })
  }

  public viewModel() {
    this.ok({ summary: { viewModel: new MyViewModel() } })
  }

  public async modelInArrayElement() {
    this.ok([{ user: await User.firstOrFail() }])
  }

  public async respondWithModel() {
    this.respond({ user: await User.firstOrFail() })
  }

  public async createdWithModel() {
    this.created({ user: await User.firstOrFail() })
  }

  public async nonAuthoritativeInformationWithModel() {
    this.nonAuthoritativeInformation({ user: await User.firstOrFail() })
  }

  public async conflictWithModel() {
    this.conflict({ user: await User.firstOrFail() })
  }

  public async conflictWithModelAsData() {
    this.conflict(await User.firstOrFail())
  }

  @OpenAPI(User, {
    status: 200,
    paginate: true,
    serializerKey: 'summary',
  })
  public async paginatedWithModelInEnvelope() {
    const user = await User.firstOrFail()
    const users = await User.order('createdAt').paginate({ page: 1 })
    this.ok({ ...users, owner: user })
  }

  public async nestedSerializerBuilder() {
    const user = await User.firstOrFail()
    this.serializerPassthrough({ howyadoin: 'howyadoin' })
    this.ok({ conflict: UserConflictSerializer({ reason: 'taken', user }) })
  }

  public async nestedSerializerBuilderArray() {
    const user = await User.firstOrFail()
    this.serializerPassthrough({ howyadoin: 'howyadoin' })
    this.ok({ conflicts: [UserConflictSerializer({ reason: 'taken', user })] })
  }

  public async nestedSerializerBuilderInConflict() {
    const user = await User.firstOrFail()
    this.serializerPassthrough({ howyadoin: 'howyadoin' })
    this.conflict({ conflict: UserConflictSerializer({ reason: 'taken', user }) })
  }

  public datesAndTimes() {
    this.ok({
      times: [
        {
          at: DateTime.fromISO('2026-12-16T10:11:12.000Z', { zone: 'UTC' }),
          on: CalendarDate.fromISO('2026-12-16'),
          clock: ClockTime.fromISO('10:11:12'),
        },
      ],
    })
  }

  public async modelInSerializerOutput() {
    this.ok(UserHolderSerializer(new UserHolder(await User.firstOrFail())))
  }

  public async modelInNestedSerializerOutput() {
    this.ok({ holder: UserHolderSerializer(new UserHolder(await User.firstOrFail())) })
  }

  public async modelInViewModelSerializerOutput() {
    this.ok([new UserHolder(await User.firstOrFail())])
  }

  @OpenAPI(UserHolderSerializer, { status: 200 })
  public async modelInDeclaredSerializerOutput() {
    this.ok(new UserHolder(await User.firstOrFail()))
  }

  public async modelInClassInstance() {
    this.ok({ result: new UserResult(await User.firstOrFail()) })
  }

  public async modelInClassInstanceInConflict() {
    this.conflict(new UserResult(await User.firstOrFail()))
  }
}
