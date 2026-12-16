import { CalendarDate, ClockTime, DateTime } from '@rvoh/dream'
import renderSerializerBuilders from '../../../src/helpers/renderSerializerBuilders.js'
import User from '../../../test-app/src/app/models/User.js'
import UserSerializer, {
  UserConflictSerializer,
} from '../../../test-app/src/app/serializers/UserSerializer.js'
import UserHolderSerializer from '../../../test-app/src/app/serializers/ViewModels/UserHolderSerializer.js'
import MyViewModel from '../../../test-app/src/app/view-models/MyViewModel.js'
import UserHolder from '../../../test-app/src/app/view-models/UserHolder.js'

class UserResult {
  constructor(public user: unknown) {}
}

class Point {
  constructor(
    public x: number,
    public y: number,
  ) {}
}

describe('renderSerializerBuilders', () => {
  let user: User

  beforeEach(async () => {
    user = await User.create({ email: 'render@builders', password: 'howyadoin', name: 'fredo' })
  })

  it('renders a serializer builder', () => {
    expect(renderSerializerBuilders(UserSerializer(user))).toEqual({
      data: { id: user.id, email: 'render@builders', name: 'fredo' },
      unrendered: null,
    })
  })

  it('renders serializer builders nested in plain objects and arrays, with the passthrough', () => {
    const { data, unrendered } = renderSerializerBuilders(
      { a: [{ b: UserConflictSerializer({ reason: 'taken', user }) }] },
      { howyadoin: 'howyadoin' },
    )
    expect(unrendered).toBeNull()
    expect(data).toEqual({ a: [{ b: { reason: 'taken', user: { id: user.id, howyadoin: 'howyadoin' } } }] })
  })

  it('does not change the data it was given', () => {
    const original = { users: [UserSerializer(user)] }
    renderSerializerBuilders(original)
    expect(original.users[0]).not.toEqual({ id: user.id, email: 'render@builders', name: 'fredo' })
  })

  it('returns plain data holding nothing to render as it was given', () => {
    const plain = { a: [1, 'two', { three: null }] }
    expect(renderSerializerBuilders(plain).data).toBe(plain)
  })

  it('passes dates, times and other class instances untouched', () => {
    const at = DateTime.now()
    const on = CalendarDate.today()
    const clock = ClockTime.now()
    const date = new Date()
    const map = new Map([['user', user]])
    const plain = { at, on, clock, date, map }

    const { data, unrendered } = renderSerializerBuilders(plain)
    expect(unrendered).toBeNull()
    expect(data).toBe(plain)
  })

  it('finds a Dream model nested in plain data, with its path', () => {
    const { unrendered } = renderSerializerBuilders({ results: [{ ok: true }, { 'odd key': user }] })
    expect(unrendered?.path).toEqual('results[1]["odd key"]')
    expect(unrendered?.value).toBe(user)
  })

  it('finds a Dream model given as the data itself, with an empty path', () => {
    const { unrendered } = renderSerializerBuilders(user)
    expect(unrendered).toEqual({ path: '', value: user })
  })

  it('finds a view model nested in plain data', () => {
    const viewModel = new MyViewModel()
    const { unrendered } = renderSerializerBuilders({ viewModel })
    expect(unrendered).toEqual({ path: 'viewModel', value: viewModel })
  })

  it('descends a plain object with a serializers key, which is not a view model', () => {
    const { unrendered } = renderSerializerBuilders({ serializers: { default: 'x' }, nested: { user } })
    expect(unrendered?.path).toEqual('nested.user')
  })

  it('does not hang on a self-referencing plain object', () => {
    const cyclic: Record<string, unknown> = { a: 1 }
    cyclic.self = cyclic
    cyclic.list = [cyclic]

    const { data, unrendered } = renderSerializerBuilders(cyclic)
    expect(unrendered).toBeNull()
    expect(data).toBe(cyclic)
  })

  it('finds a model reachable through a cycle', () => {
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    cyclic.user = user

    expect(renderSerializerBuilders(cyclic).unrendered?.path).toEqual('user')
  })

  it('finds a Dream model in the output of a serializer builder given as the data', () => {
    const { unrendered } = renderSerializerBuilders(UserHolderSerializer(new UserHolder(user)))
    expect(unrendered).toEqual({ path: 'user', value: user })
  })

  it('finds a Dream model in the output of a nested serializer builder, with its path', () => {
    const { unrendered } = renderSerializerBuilders({ e: [UserHolderSerializer(new UserHolder(user))] })
    expect(unrendered).toEqual({ path: 'e[0].user', value: user })
  })

  it('finds a Dream model held by a class instance given as the data', () => {
    const { unrendered } = renderSerializerBuilders(new UserResult(user))
    expect(unrendered).toEqual({ path: 'user', value: user })
  })

  it('finds a Dream model held by a class instance nested in plain data, at any depth', () => {
    const { unrendered } = renderSerializerBuilders({
      result: new UserResult({ list: [new UserResult(user)] }),
    })
    expect(unrendered).toEqual({ path: 'result.user.list[0].user', value: user })
  })

  it('finds a view model held by a class instance', () => {
    const viewModel = new MyViewModel()
    expect(renderSerializerBuilders({ result: new UserResult(viewModel) }).unrendered).toEqual({
      path: 'result.user',
      value: viewModel,
    })
  })

  it('passes a class instance holding no model untouched, without copying it', () => {
    const point = new Point(1, 2)
    const plain = { point, results: [new UserResult({ point })] }

    const { data, unrendered } = renderSerializerBuilders(plain)
    expect(unrendered).toBeNull()
    expect(data).toBe(plain)
  })

  it('does not descend a class instance with a toJSON function, which JSON-encoding does not', () => {
    class Encoded {
      constructor(public user: User) {}
      public toJSON() {
        return { id: this.user.id }
      }
    }

    expect(renderSerializerBuilders({ encoded: new Encoded(user) }).unrendered).toBeNull()
  })

  it('does not hang on a self-referencing class instance', () => {
    const result = new UserResult(null)
    result.user = { back: result }

    expect(renderSerializerBuilders({ result }).unrendered).toBeNull()
  })
})
