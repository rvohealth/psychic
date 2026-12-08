import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    dir: './spec/features',
    globals: true,
    setupFiles: ['luxon-jest-matchers', './spec/features/setup/hooks.js'],
    fileParallelism: false,
    maxConcurrency: 1,
    maxWorkers: 1,
    // Every spec file runs in one shared process: the app, its server and Firefox start once a run
    // (spec/features/setup/hooks.ts), and each file gets a page in a fresh browser context
    // (spec/features/helpers/getPage.ts). A file must not leave module, global or env state behind for
    // the next. Needs Vitest 5 (vitest#11073).
    isolate: false,
    // Repeat an order with --sequence.seed=<the seed printed at the start of the run>.
    sequence: { shuffle: { files: true } },
    mockReset: true,
    watch: false,
    printConsoleTrace: true,

    globalSetup: './spec/features/setup/globalSetup.js',
  },
})
