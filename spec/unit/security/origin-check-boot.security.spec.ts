import PsychicApp from '../../../src/psychic-app/index.js'
import psychicConfCb from '../../../test-app/src/conf/app.js'
import dreamCb from '../../../test-app/src/conf/dream.js'

// A setting that reads as if it turned the check on, but does not say what
// Psychic would do with it, must not boot: the app would run unprotected, or
// refuse its sign-in callback, with nothing to show why.

describe('an invalid psy.set("originCheck", …)', () => {
  // resolves to the setting, and not to the app, whose keys a failing
  // expectation would print
  const init = async (value: unknown) => {
    const psychicApp = await PsychicApp.init(async psy => {
      await psychicConfCb(psy)
      psy.set('originCheck', value as boolean)
    }, dreamCb)
    return psychicApp.originCheck
  }

  it.each<[string, unknown]>([
    ['undefined', undefined],
    ['null', null],
    ['a string', 'true'],
    ['a function', () => true],
    ['an array', []],
    ['an object without exempt', {}],
    ['an exempt that is not a function', { exempt: ['/auth/apple/callback'] }],
    ['a misspelled key', { exempts: () => true }],
    ['an unknown key beside exempt', { exempt: () => true, origins: [] }],
  ])('refuses to boot with %s, saying what to set instead', async (_, value) => {
    await expect(init(value)).rejects.toThrow(/psy\.set\('originCheck', true\)/)
  })

  it.each<[string, unknown]>([
    ['true', true],
    ['false', false],
    ['an exempt function', { exempt: () => false }],
  ])('boots with %s', async (_, value) => {
    expect(await init(value)).toEqual(value)
  })

  it('is off when the app never sets it', () => {
    expect(new PsychicApp().originCheck).toEqual(false)
  })

  it('is refused by the types', () => {
    const app = new PsychicApp()

    // @ts-expect-error — the ts-expect-error itself is the compile-time proof
    expect(() => app.set('originCheck', 'true')).toThrow()
    // @ts-expect-error — an object must have exempt
    expect(() => app.set('originCheck', {})).toThrow()
    // @ts-expect-error — an unknown key
    expect(() => app.set('originCheck', { exempt: () => true, origins: [] })).toThrow()
    // @ts-expect-error — exempt is synchronous: a promise is not true, so it would exempt nothing
    app.set('originCheck', { exempt: () => Promise.resolve(true) })
  })
})
