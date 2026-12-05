import { newPageInSharedBrowser } from '@rvoh/psychic-spec-helpers'
import { LaunchOptions, Page } from 'puppeteer'

// A page in a new browser context of the browser this process shares; the launch options apply only when
// that browser is launched.
export default async function getPage(opts?: LaunchOptions): Promise<Page> {
  const page = await newPageInSharedBrowser({
    headless: process.env.HEADLESS !== '0',
    timeout: 20000,
    ...opts,
  })

  // set the browser dimensions prior to running specs
  await page.setViewport({ width: 1200, height: 800 })

  return page
}
