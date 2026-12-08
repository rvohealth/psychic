import { vi } from 'vitest'
import PsychicApp from '../../../src/psychic-app/index.js'
import { PsychicServer } from '../../../src/package-exports/index.js'
import withLoopbackAgent from '../helpers/withLoopbackAgent.js'

// R-006 @koa/cors defaults `origin` to '*' when called with no options, which
// would emit Access-Control-Allow-Origin: * on every response — a foot-gun
// for an API serving user-scoped data. Psychic now skips mounting @koa/cors
// entirely when the app hasn't called psy.set('cors', ...). Apps opt in to
// cross-origin by configuring cors explicitly.

describe('CORS defaults (R-006)', () => {
  describe('when corsOptions is unset', () => {
    it('does not set Access-Control-Allow-Origin on cross-origin requests', async () => {
      const app = PsychicApp.getOrFail()
      vi.spyOn(app, 'corsOptions', 'get').mockReturnValue(undefined as never)

      // Boot a server of its own: specRequest's server is booted once per
      // process and shared by every spec file, so it may already have mounted
      // @koa/cors from the corsOptions an earlier file's app had set.
      const server = new PsychicServer()
      await server.boot()
      const res = await withLoopbackAgent(server.koaApp, agent =>
        agent.get('/ping').set('Origin', 'https://evil.example'),
      )

      expect(res.status).toEqual(200)
      expect(res.headers['access-control-allow-origin']).toBeUndefined()
      expect(res.headers['access-control-allow-credentials']).toBeUndefined()
    })
  })
})
