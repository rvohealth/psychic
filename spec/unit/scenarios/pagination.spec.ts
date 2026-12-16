import { specRequest as request } from '@rvoh/psychic-spec-helpers'
import PsychicApp from '../../../src/psychic-app/index.js'
import PsychicServer from '../../../src/server/index.js'
import User from '../../../test-app/src/app/models/User.js'

describe('when using a controller that implements pagination', () => {
  beforeEach(async () => {
    await request.init(PsychicServer)
  })

  it('correctly paginates results', async () => {
    const user = await User.create({ email: 'how@yadoin', password: 'howyadoin', name: 'fredo' })
    const results = await request.get('/users/paginated', 200)

    expect(results.body).toEqual({
      recordCount: 1,
      pageCount: 1,
      currentPage: 1,
      results: [{ id: user.id }],
    })
  })

  context('a model in a key of the paginated envelope other than results', () => {
    it('responds 500 with an empty body, naming the path and the model', async () => {
      const logWithLevelSpy = vi.spyOn(PsychicApp, 'logWithLevel')
      await User.create({ email: 'how@yadoin', password: 'howyadoin', name: 'fredo' })

      const res = await request.get('/unrendered-response-data/paginated-with-model-in-envelope', 500)

      expect(res.body).toEqual({})
      const errors = logWithLevelSpy.mock.calls.filter(([level]) => level === 'error')
      expect(errors).toHaveLength(1)
      expect(errors[0]![1]).toContain('action: paginatedWithModelInEnvelope')
      expect(errors[0]![1]).toContain('path: owner')
      expect(errors[0]![1]).toContain('value: User (a Dream model)')
    })
  })

  context('pagination', () => {
    beforeEach(async () => {
      // user a loop, not promise.all, so that the model ids are in a deterministic order
      for (let i = 0; i < 25; i++) {
        await User.create({ email: `how@yadoin${i}`, password: 'howyadoin', name: 'fredo' })
      }
    })

    context('query is sent with page param', () => {
      it('responds to page param', async () => {
        const user = await User.create({ email: 'how@yadoin', password: 'howyadoin', name: 'fredo' })
        const results = await request.get('/users/paginated', 200, { query: { page: 2 } })

        expect(results.body).toEqual({
          recordCount: 26,
          pageCount: 2,
          currentPage: 2,
          results: [{ id: user.id }],
        })
      })
    })

    context('request body is sent with page param', () => {
      it('responds to page param', async () => {
        const user = await User.create({ email: 'how@yadoin', password: 'howyadoin', name: 'fredo' })
        const results = await request.post('/users/paginated-post', 200, { data: { page: 2 } })

        expect(results.body).toEqual({
          recordCount: 26,
          pageCount: 2,
          currentPage: 2,
          results: [{ id: user.id }],
        })
      })
    })
  })
})
