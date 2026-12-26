import PsychicServer from '../../../src/server/index.js'
import withLoopbackAgent from '../helpers/withLoopbackAgent.js'

// The declared pattern takes seconds on this value, doubling with each letter,
// and its maxLength of 16 is what keeps it from running. The bound is far from
// both: with the guard the request takes a few milliseconds.
const TOO_LONG = `${'n'.repeat(32)}!`
const BOUND_MS = 2000

describe('a form field whose text is longer than its declared maxLength', () => {
  it.each([
    ['a field', 'fields', `slug=${TOO_LONG}`, 400],
    ['a field, without validation', 'fields-without-validation', `slug=${TOO_LONG}`, 200],
    ['a variant of the body', 'variants', `kind=lettered&slug=${TOO_LONG}`, 400],
    [
      'a variant of the body, without validation',
      'variants-without-validation',
      `kind=lettered&slug=${TOO_LONG}`,
      200,
    ],
    ['a variant inside another', 'fields', `union[inner][kind]=lettered&union[inner][slug]=${TOO_LONG}`, 400],
  ])('is not run through its declared pattern, in %s', async (_, path, body, expectedStatus) => {
    const server = new PsychicServer()
    await server.boot()

    await withLoopbackAgent(server.koaApp, async agent => {
      const start = performance.now()
      const { status } = await agent
        .post(`/form-body-conversion-tests/${path}`)
        .set('Content-Type', 'application/x-www-form-urlencoded')
        .send(body)

      expect(performance.now() - start).toBeLessThan(BOUND_MS)
      expect(status).toEqual(expectedStatus)
    })
  })
})
