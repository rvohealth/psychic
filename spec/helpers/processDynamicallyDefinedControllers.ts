import { PsychicController } from '../../src/package-exports/index.js'

export default function processDynamicallyDefinedControllers(
  ...controllerClasses: (typeof PsychicController)[]
) {
  PsychicController['globallyInitializingDecorators'] = true
  try {
    controllerClasses.forEach(controllerClass => {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-explicit-any
      new controllerClass({} as any, { action: 'a' })
    })
  } finally {
    // reset even when a constructor throws, so later spec files in the same process are unaffected
    PsychicController['globallyInitializingDecorators'] = false
  }
}
