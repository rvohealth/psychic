import { Dream, DreamApp } from '@rvoh/dream'
import { provideDreamViteMatchers, truncate } from '@rvoh/dream-spec-helpers'
import initializePsychicApp from '../../../test-app/src/cli/helpers/initializePsychicApp.js'

provideDreamViteMatchers(Dream)

// define global context variable, setting it equal to describe
// eslint-disable-next-line @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any
;(global as any).context = describe

beforeEach(async () => {
  try {
    await initializePsychicApp()
  } catch (error) {
    console.error(error)
    throw error
  }

  await truncate(DreamApp)
})

// After every spec example, undo vi.stubGlobal, vi.stubEnv and fake timers, which no config option fully
// undoes: unstubGlobals and unstubEnvs clear stubs only before the next example, so with isolate: false
// the next spec file's imports and beforeAll would still see the last example's, and nothing turns fake
// timers off. Stub, and turn on fake timers, in beforeEach or the example itself, not in beforeAll.
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})
