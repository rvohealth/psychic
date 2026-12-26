import PsychicApp from '../../../src/psychic-app/index.js'
import psychicConfCb from '../../../test-app/src/conf/app.js'
import dreamCb from '../../../test-app/src/conf/dream.js'

// A setting that reads as if it refused forms, but does not say so in a way
// Psychic defines, must not boot: the app would go on taking them.

describe('an invalid psy.set("refuseUndeclaredForms", …)', () => {
  // resolves to the setting, and not to the app, whose keys a failing
  // expectation would print
  const init = async (value: unknown) => {
    const psychicApp = await PsychicApp.init(async psy => {
      await psychicConfCb(psy)
      psy.set('refuseUndeclaredForms', value as boolean)
    }, dreamCb)
    return psychicApp.refuseUndeclaredForms
  }

  it.each<[string, unknown]>([
    ['undefined', undefined],
    ['null', null],
    ['a string', 'true'],
    ['a function', () => true],
    ['an object', { except: ['/webhooks/twilio'] }],
  ])('refuses to boot with %s, saying what to set instead', async (_, value) => {
    await expect(init(value)).rejects.toThrow(/psy\.set\('refuseUndeclaredForms', true\)/)
  })

  it.each([true, false])('boots with %s', async value => {
    expect(await init(value)).toEqual(value)
  })

  it('is off when the app never sets it', () => {
    expect(new PsychicApp().refuseUndeclaredForms).toEqual(false)
  })

  it('is refused by the types', () => {
    // @ts-expect-error — the ts-expect-error itself is the compile-time proof
    expect(() => new PsychicApp().set('refuseUndeclaredForms', 'true')).toThrow()
  })
})
