import { Dream, DreamApp } from '@rvoh/dream'
import { provideDreamViteMatchers, truncate } from '@rvoh/dream-spec-helpers'
import { providePuppeteerViteMatchers } from '@rvoh/psychic-spec-helpers'
import { Page } from 'puppeteer'
import { PsychicServer } from '../../../src/package-exports/index.js'
import initializePsychicApp from '../../../test-app/src/cli/helpers/initializePsychicApp.js'
import getPage from '../helpers/getPage.js'

provideDreamViteMatchers(Dream)
providePuppeteerViteMatchers()

// define global context variable, setting it equal to describe
// eslint-disable-next-line @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any
;(global as any).context = describe

// The app and its server boot once per process and run until it exits. With isolate: false every spec file
// runs in this one process, so a server started and stopped per file would run the shutdown hooks and close
// the database connections for each file, and every start adds SIGINT/SIGTERM listeners to the process.
// This setup file is evaluated again for each spec file, so the boot is kept on globalThis, not in a
// variable here.
const SPEC_SERVER_KEY = Symbol.for('psychic:featureSpecServer')

function bootSpecServerOnce(): Promise<PsychicServer> {
  const store = globalThis as unknown as Record<symbol, Promise<PsychicServer> | undefined>
  return (store[SPEC_SERVER_KEY] ??= (async () => {
    try {
      await initializePsychicApp()
    } catch (err) {
      console.error(err)
      throw err
    }

    const server = new PsychicServer()
    await server.start(parseInt(process.env.DEV_SERVER_PORT || '7778'))
    return server
  })())
}

// this file's page: a fresh browser context in the process's shared browser
let filePage: Page | undefined

beforeAll(async () => {
  await bootSpecServerOnce()

  filePage = await getPage()
  ;(globalThis as { page?: Page }).page = filePage
})

beforeEach(async () => {
  await truncate(DreamApp)
})

afterAll(async () => {
  await filePage?.browserContext().close()
})
