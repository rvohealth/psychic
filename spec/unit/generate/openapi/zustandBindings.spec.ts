import { DreamCLI } from '@rvoh/dream/system'
import fs from 'node:fs/promises'
import { MockInstance } from 'vitest'
import { CannotConfirmOverwriteError } from '../../../../src/cli/helpers/confirmOverwrite.js'
import generateZustandStoreFromSdk from '../../../../src/generate/helpers/zustandBindings/generateStoreFromSdk.js'
import promptForOptions from '../../../../src/generate/helpers/zustandBindings/promptForOptions.js'
import generateOpenapiZustandBindings from '../../../../src/generate/openapi/zustandBindings.js'

describe('generateOpenapiZustandBindings', () => {
  let dreamCliSpy: MockInstance

  const initializerPath = 'test-app/src/conf/initializers/openapi/myApi.ts'
  const clientConfigPath = 'test-client/app/api/myApi/client.ts'

  const fullOptions = {
    exportName: 'myApi',
    schemaFile: './src/openapi/openapi.json',
    outputDir: 'test-client/app/api/myApi/generated',
    clientConfigFile: clientConfigPath,
  }

  let originalBypassCliPrompt: string | undefined

  beforeAll(() => {
    originalBypassCliPrompt = process.env.BYPASS_CLI_PROMPT
    process.env.BYPASS_CLI_PROMPT = '1'
  })

  // spec files share a process, so put back what the next file expects
  afterAll(() => {
    if (originalBypassCliPrompt === undefined) delete process.env.BYPASS_CLI_PROMPT
    else process.env.BYPASS_CLI_PROMPT = originalBypassCliPrompt
  })

  beforeEach(async () => {
    dreamCliSpy = vi.spyOn(DreamCLI, 'spawn').mockResolvedValue(undefined)
    await cleanup()
  })

  afterEach(async () => {
    await cleanup()
  })

  async function cleanup() {
    for (const initializerFilename of ['myApi.ts', 'testappApi.ts']) {
      try {
        await fs.rm(`./test-app/src/conf/initializers/openapi/${initializerFilename}`)
      } catch {
        // noop
      }
    }

    try {
      await fs.rm('./test-client', { recursive: true })
    } catch {
      // noop
    }
  }

  context('clientConfigFile', () => {
    context('the clientConfigFile does not exist', () => {
      it('generates a client config file that configures the @hey-api/openapi-ts client', async () => {
        await generateOpenapiZustandBindings({
          ...fullOptions,
        })

        const contents = (await fs.readFile(clientConfigPath)).toString()

        expect(contents).toEqual(`\
import { client } from './generated/client.gen'

function baseUrl() {
  // add custom code here for determining your application's baseUrl
  // this would generally be something different, depending on if you
  // are in dev/test/production environments. For dev, you might want
  // http://localhost:7777, while test may be http://localhost:7778, or
  // some other port, depending on how you have your spec hooks configured.
  // for production, it should be the real host for your application, i.e.
  // https://myapi.com

  return 'http://localhost:7777'
}

client.setConfig({
  baseUrl: baseUrl(),
  credentials: 'include',

  // you can customize headers here, for example to add auth tokens:
  // headers: {
  //   Authorization: \`Bearer \${getToken()}\`,
  // },
})`)
      })
    })

    context('the clientConfigFile already exists with user customizations', () => {
      beforeEach(async () => {
        await fs.mkdir('test-client/app/api/myApi', { recursive: true })
        await fs.writeFile(clientConfigPath, 'hello world')
      })

      it('keeps every file untouched when the overwrite prompt is declined (no file is written before the prompt)', async () => {
        const confirm = vi.fn().mockResolvedValue(false)

        await generateOpenapiZustandBindings({ ...fullOptions }, { confirm })

        expect(confirm).toHaveBeenCalledWith([clientConfigPath])
        expect((await fs.readFile(clientConfigPath)).toString()).toEqual('hello world')
        // the initializer (a missing target) must not have been created either
        await expect(fs.access(initializerPath)).rejects.toThrow()
      })

      it('overwrites the customized scaffold when the prompt is confirmed', async () => {
        const confirm = vi.fn().mockResolvedValue(true)

        await generateOpenapiZustandBindings({ ...fullOptions }, { confirm })

        const contents = (await fs.readFile(clientConfigPath)).toString()
        expect(contents).toContain('client.setConfig({')
        expect((await fs.readFile(initializerPath)).toString()).toContain('generateZustandStoreFromSdk')
      })
    })
  })

  context('the import of the generated client', () => {
    it('is computed from the config file to <outputDir>/client.gen (default layout)', async () => {
      await generateOpenapiZustandBindings({ ...fullOptions })

      expect((await fs.readFile(clientConfigPath)).toString()).toContain(
        "import { client } from './generated/client.gen'",
      )
    })

    it('is computed for a custom layout', async () => {
      const customConfigPath = 'test-client/app/api/config/myApiClient.ts'

      await generateOpenapiZustandBindings({
        ...fullOptions,
        outputDir: 'test-client/app/gen/myApi',
        clientConfigFile: customConfigPath,
      })

      expect((await fs.readFile(customConfigPath)).toString()).toContain(
        "import { client } from '../../gen/myApi/client.gen'",
      )
    })
    it('is ./-prefixed for a dot-prefixed outputDir', async () => {
      const customConfigPath = 'test-client/app/api/myApi/client.ts'

      await generateOpenapiZustandBindings({
        ...fullOptions,
        outputDir: 'test-client/app/api/myApi/.generated',
        clientConfigFile: customConfigPath,
      })

      expect((await fs.readFile(customConfigPath)).toString()).toContain(
        "import { client } from './.generated/client.gen'",
      )
    })
  })

  context('defaults', () => {
    it('generate into a subfolder, keeping the clientConfigFile outside the outputDir that openapi-ts deletes on every sync', async () => {
      const opts = await promptForOptions({ exportName: 'myApi' })

      expect(opts.outputDir).toEqual('../client/app/api/myApi/generated')
      expect(opts.clientConfigFile).toEqual('../client/app/api/myApi/client.ts')
    })
  })

  context('a clientConfigFile inside the outputDir', () => {
    const nestedCases: [string, string, string][] = [
      [
        'directly inside',
        'test-client/app/api/myApi/generated/client.ts',
        'test-client/app/api/myApi/generated',
      ],
      [
        'in a subfolder',
        'test-client/app/api/myApi/generated/sub/client.ts',
        'test-client/app/api/myApi/generated',
      ],
      [
        'via .. segments',
        'test-client/app/api/other/../myApi/generated/client.ts',
        'test-client/app/api/myApi/generated',
      ],
      [
        'with a trailing slash on outputDir',
        'test-client/app/api/myApi/generated/client.ts',
        'test-client/app/api/myApi/generated/',
      ],
      [
        'when it is the outputDir itself',
        'test-client/app/api/myApi/generated',
        'test-client/app/api/myApi/generated',
      ],
    ]
    for (const [description, clientConfigFile, outputDir] of nestedCases) {
      it(`is rejected before anything is written or installed (${description})`, async () => {
        await expect(
          generateOpenapiZustandBindings({ ...fullOptions, clientConfigFile, outputDir }),
        ).rejects.toThrow(/deletes/)

        await expect(fs.access(initializerPath)).rejects.toThrow()
        await expect(fs.access('test-client')).rejects.toThrow()
        expect(dreamCliSpy).not.toHaveBeenCalled()
      })
    }

    it('does not treat a config file whose name begins with two dots as outside the outputDir', async () => {
      await expect(
        generateOpenapiZustandBindings({
          ...fullOptions,
          clientConfigFile: 'test-client/app/api/myApi/generated/..cfg.ts',
          outputDir: 'test-client/app/api/myApi/generated',
        }),
      ).rejects.toThrow(/deletes/)
    })

    it('does not treat a sibling with a shared name prefix as nested', async () => {
      await generateOpenapiZustandBindings({
        ...fullOptions,
        outputDir: 'test-client/app/api/myApi/generated',
        clientConfigFile: 'test-client/app/api/myApi/generated2/client.ts',
      })

      await fs.access('test-client/app/api/myApi/generated2/client.ts')
    })
  })

  context('psychic initializer', () => {
    it('generates a psychic initializer that runs @hey-api/openapi-ts and generates the zustand store on sync', async () => {
      await generateOpenapiZustandBindings({
        ...fullOptions,
        clientConfigFile: clientConfigPath,
      })

      const contents = (await fs.readFile(initializerPath)).toString()
      expect(contents).toEqual(`\
import { DreamCLI } from '@rvoh/dream/system'
import { PsychicApp } from '@rvoh/psychic'
import { generateZustandStoreFromSdk } from '@rvoh/psychic/system'
import AppEnv from '../../AppEnv.js'

export default function initializeMyApi(psy: PsychicApp) {
  psy.on('cli:sync', async () => {
    if (AppEnv.isDevelopmentOrTest) {
      await DreamCLI.logger.logProgress(\`[myApi] syncing...\`, async () => {
        await DreamCLI.spawn('pnpm', {
          args: ["exec","openapi-ts","-i","./src/openapi/openapi.json","-o","test-client/app/api/myApi/generated"],
          onStdout: message => {
            DreamCLI.logger.logContinueProgress(\`[myApi]\` + ' ' + message, {
              logPrefixColor: 'green',
            })
          },
        })
      })

      await DreamCLI.logger.logProgress(\`[myApi] generating zustand store...\`, async () => {
        await generateZustandStoreFromSdk('test-client/app/api/myApi/generated')
      })
    }
  })
}`)
    })

    context('when the initializer already exists without store generation', () => {
      beforeEach(async () => {
        await fs.mkdir('test-app/src/conf/initializers/openapi', { recursive: true })
        await fs.writeFile(
          initializerPath,
          `\
import { DreamCLI } from '@rvoh/dream/system'
import { PsychicApp } from '@rvoh/psychic'
import AppEnv from '../../AppEnv.js'

export default function initializeMyApi(psy: PsychicApp) {
  psy.on('cli:sync', async () => {
    if (AppEnv.isDevelopmentOrTest) {
      await DreamCLI.logger.logProgress(\`[myApi] syncing...\`, async () => {
        await DreamCLI.spawn('pnpm', {
          args: ["exec","openapi-ts","-i","./src/openapi/openapi.json","-o","test-client/app/api/myApi/generated"],
          onStdout: message => {
            DreamCLI.logger.logContinueProgress(\`[myApi]\` + ' ' + message, {
              logPrefixColor: 'green',
            })
          },
        })
      })
    }
  })
}`,
        )
      })

      it('prompts with the initializer path and regenerates it to include store generation on confirmation', async () => {
        const confirm = vi.fn().mockResolvedValue(true)

        await generateOpenapiZustandBindings({ ...fullOptions }, { confirm })

        expect(confirm).toHaveBeenCalledTimes(1)
        expect(confirm).toHaveBeenCalledWith([expect.stringContaining('myApi.ts') as string])

        const contents = (await fs.readFile(initializerPath)).toString()
        expect(contents).toContain('generateZustandStoreFromSdk')
      })

      it('leaves the initializer untouched when the prompt is declined, and skips the follow-on package install', async () => {
        const confirm = vi.fn().mockResolvedValue(false)
        dreamCliSpy.mockClear()

        await generateOpenapiZustandBindings({ ...fullOptions }, { confirm })

        const contents = (await fs.readFile(initializerPath)).toString()
        expect(contents).not.toContain('generateZustandStoreFromSdk')
        expect(dreamCliSpy).not.toHaveBeenCalled()
      })

      it('fails loudly before any write instead of silently choosing when the prompt is bypassed', async () => {
        // BYPASS_CLI_PROMPT=1 (set for this suite) would short-circuit
        // cliPrompt to '', so the default confirm must throw rather than
        // treating that as an answer
        await expect(generateOpenapiZustandBindings({ ...fullOptions })).rejects.toThrow(
          CannotConfirmOverwriteError,
        )

        const contents = (await fs.readFile(initializerPath)).toString()
        expect(contents).not.toContain('generateZustandStoreFromSdk')
        // the client config (a missing target) must not have been created either
        await expect(fs.access(clientConfigPath)).rejects.toThrow()
      })
    })

    context('when the initializer already exists and matches the expected output', () => {
      beforeEach(async () => {
        // first run to create the initializer
        await generateOpenapiZustandBindings({ ...fullOptions })
      })

      it('silently no-ops without prompting', async () => {
        const confirm = vi.fn()
        const contentsBefore = (await fs.readFile(initializerPath)).toString()

        await generateOpenapiZustandBindings({ ...fullOptions }, { confirm })

        expect(confirm).not.toHaveBeenCalled()
        const contentsAfter = (await fs.readFile(initializerPath)).toString()
        expect(contentsAfter).toEqual(contentsBefore)
      })
    })
  })

  context('@hey-api/openapi-ts package', () => {
    it('adds the @hey-api/openapi-ts package as a dev dependency', async () => {
      await generateOpenapiZustandBindings({
        exportName: 'myApi',
        clientConfigFile: clientConfigPath,
      })

      expect(dreamCliSpy).toHaveBeenCalledWith('pnpm', { args: ['add', '-D', '@hey-api/openapi-ts'] })
    })
  })
})

describe('generateZustandStoreFromSdk', () => {
  const outputDir = 'test-client/app/api/myApi'

  beforeEach(async () => {
    await cleanup()
  })

  afterEach(async () => {
    await cleanup()
  })

  async function cleanup() {
    try {
      await fs.rm('./test-client', { recursive: true })
    } catch {
      // noop
    }
  }

  context('when sdk.gen.ts does not exist', () => {
    it('does nothing', async () => {
      await generateZustandStoreFromSdk(outputDir)

      await expect(fs.access(`${outputDir}/store.gen.ts`)).rejects.toThrow()
    })
  })

  context('when sdk.gen.ts has no exported functions', () => {
    beforeEach(async () => {
      await fs.mkdir(outputDir, { recursive: true })
      await fs.writeFile(`${outputDir}/sdk.gen.ts`, '// empty sdk')
    })

    it('does nothing', async () => {
      await generateZustandStoreFromSdk(outputDir)

      await expect(fs.access(`${outputDir}/store.gen.ts`)).rejects.toThrow()
    })
  })

  context('when sdk.gen.ts has exported functions', () => {
    beforeEach(async () => {
      await fs.mkdir(outputDir, { recursive: true })
      await fs.writeFile(
        `${outputDir}/sdk.gen.ts`,
        `\
export const getApiUsers = (options?: Options<GetApiUsersData>) => {
  return (options?.client ?? client).get<GetApiUsersResponse>({
    url: '/api/users',
  })
}

export const postApiUsers = (options: Options<PostApiUsersData>) => {
  return (options?.client ?? client).post<PostApiUsersResponse>({
    url: '/api/users',
    body: options.body,
  })
}

export const patchApiUsersById = (options: Options<PatchApiUsersByIdData>) => {
  return (options?.client ?? client).patch<PatchApiUsersByIdResponse>({
    url: '/api/users/{id}',
    path: { id: options.path.id },
    body: options.body,
  })
}`,
      )
    })

    it('generates store.gen.ts with a Zustand store hook for each SDK function', async () => {
      await generateZustandStoreFromSdk(outputDir)

      const contents = (await fs.readFile(`${outputDir}/store.gen.ts`)).toString()

      expect(contents).toContain("import { create } from 'zustand'")
      expect(contents).toContain("import * as sdk from './sdk.gen'")
      expect(contents).toContain('export const useGetApiUsers = createSdkStore(sdk.getApiUsers)')
      expect(contents).toContain('export const usePostApiUsers = createSdkStore(sdk.postApiUsers)')
      expect(contents).toContain('export const usePatchApiUsersById = createSdkStore(sdk.patchApiUsersById)')
    })

    it('includes the createSdkStore helper with state management', async () => {
      await generateZustandStoreFromSdk(outputDir)

      const contents = (await fs.readFile(`${outputDir}/store.gen.ts`)).toString()

      expect(contents).toContain('interface SdkStore<TData, TArgs extends unknown[]>')
      expect(contents).toContain('data: TData | undefined')
      expect(contents).toContain('error: unknown')
      expect(contents).toContain('isLoading: boolean')
      expect(contents).toContain('fetch: (...args: TArgs) => Promise<TData | undefined>')
      expect(contents).toContain('reset: () => void')
      expect(contents).toContain('function createSdkStore')
    })

    it('regenerates on each call (not skipped if exists)', async () => {
      await generateZustandStoreFromSdk(outputDir)

      // update sdk.gen.ts with a new function
      await fs.writeFile(
        `${outputDir}/sdk.gen.ts`,
        `\
export const getApiPets = (options?: Options<GetApiPetsData>) => {
  return (options?.client ?? client).get<GetApiPetsResponse>({
    url: '/api/pets',
  })
}`,
      )

      await generateZustandStoreFromSdk(outputDir)

      const contents = (await fs.readFile(`${outputDir}/store.gen.ts`)).toString()

      expect(contents).toContain('export const useGetApiPets = createSdkStore(sdk.getApiPets)')
      expect(contents).not.toContain('useGetApiUsers')
      expect(contents).not.toContain('usePostApiUsers')
    })
  })
})
