import { DreamImporter } from '@rvoh/dream/system'
import PsychicController from '../../controller/index.js'
import { PsychicAppInitializerCb } from '../types.js'

export default class PsychicImporter {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public static async importControllers(controllersPath: string, importCb: (path: string) => Promise<any>) {
    const controllerPaths = await DreamImporter.ls(controllersPath)
    return await PsychicImporter.importInSequence<typeof PsychicController>(controllerPaths, importCb)
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public static async importInitializers(initializersPath: string, importCb: (path: string) => Promise<any>) {
    const initializerPaths = await DreamImporter.ls(initializersPath)
    return await PsychicImporter.importInSequence<PsychicAppInitializerCb>(initializerPaths, importCb)
  }

  public static async importServices(
    pathToServices: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    importCb: (path: string) => Promise<any>,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ): Promise<[string, any][]> {
    const servicePaths = await DreamImporter.ls(pathToServices)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return await PsychicImporter.importInSequence<any>(servicePaths, importCb)
  }

  /**
   * Imports one file at a time, and pairs each path with what its import
   * resolved to.
   *
   * The files are not imported all at once because of Vitest. Its module runner
   * evaluates a file twice when the file is fetched for the first time by its
   * absolute path, as an import callback fetches it, while a static import in
   * another file is fetching it too. The app then holds two copies of the class
   * the file exports: the one registered here, and the one every static import
   * receives. Waiting for each import to settle before the next begins keeps
   * the two fetches from overlapping.
   */
  private static async importInSequence<Imported>(
    paths: string[],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    importCb: (path: string) => Promise<any>,
  ): Promise<[string, Imported][]> {
    const imported: [string, Imported][] = []
    for (const filePath of paths) imported.push([filePath, (await importCb(filePath)) as Imported])
    return imported
  }
}
