import '../../test-app/src/conf/global.js'

import path from 'node:path'
import { configDefaults, defineConfig } from 'vitest/config'

const maxWorkers = parseInt(process.env.PSYCHIC_UNIT_MAX_WORKERS || process.env.DREAM_PARALLEL_TESTS || '1')

// Spec files that call vi.mock, vi.doMock or vi.resetModules are named *.isolated.spec.ts and run in a
// process of their own (the unit-isolated project below): in a shared process a module mock reaches every
// later file that imports the mocked module through another, and a module reset re-evaluates modules for
// every later file. eslint.config.js forbids those calls in every other spec file.
const ISOLATED_SPECS = '**/*.isolated.spec.?(c|m)[jt]s?(x)'

export default defineConfig({
  resolve: {
    alias: {
      '@rvoh/psychic/system': path.resolve('./src/package-exports/system.ts'),
      '@rvoh/psychic/errors': path.resolve('./src/package-exports/errors.ts'),
      '@rvoh/psychic/openapi': path.resolve('./src/package-exports/openapi.ts'),
      '@rvoh/psychic/types': path.resolve('./src/package-exports/types.ts'),
      '@rvoh/psychic/utils': path.resolve('./src/package-exports/utils.ts'),
      '@rvoh/psychic': path.resolve('./src/package-exports/index.ts'),
    },
  },
  test: {
    dir: './spec/unit',
    globals: true,
    setupFiles: ['luxon-jest-matchers', './spec/unit/setup/hooks.js'],
    fileParallelism: true,
    maxConcurrency: maxWorkers,
    maxWorkers,
    mockReset: true,
    watch: false,
    // Files run in a new order every time, to surface a file that depends on what an earlier one did.
    // Repeat an order with --sequence.seed=<the seed printed at the start of the run>. Vitest reads this
    // option from the root config only.
    sequence: { shuffle: { files: true } },

    globalSetup: './spec/unit/setup/globalSetup.js',

    // Both projects inherit everything above. Vitest 5 merges arrays into inline projects, so include and
    // exclude live only here (one at the root would put every file in both projects) and setupFiles is not
    // repeated. A root globalSetup runs once per run and is not inherited.
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          // Every spec file a worker runs shares one process. A file must not leave module, global or env
          // state behind for the next. Needs Vitest 5: on Vitest 4 the setup file above, listed as .js,
          // would run only for each worker's first file (vitest#11073).
          isolate: false,
          exclude: [...configDefaults.exclude, ISOLATED_SPECS],
        },
      },
      { extends: true, test: { name: 'unit-isolated', isolate: true, include: [ISOLATED_SPECS] } },
    ],
  },
})
