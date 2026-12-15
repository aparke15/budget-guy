import type { Plugin } from 'vite'

/** Written beside the app's code. Not precached: only the host uses it. */
export const MISSING_FILE_PAGE = '404.html'

/**
 * Makes a missing piece of the app's code a 404.
 *
 * Cloudflare Pages answers every path it has no file for with index.html and "200 OK", which is what
 * lets /accounts open the app. A missing chunk gets the same answer, so a device updating while a
 * deploy is still arriving would save that page in place of the app's code and open to a blank
 * screen. Pages uses the closest 404.html instead if there is one, so this puts one in the code's
 * folder only. One at the top level would turn the app's own pages into 404s too.
 */
export function missingFiles(): Plugin {
  let folder = 'assets'
  return {
    name: 'kit:missing-files',
    configResolved(config) {
      folder = config.build.assetsDir
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: `${folder}/${MISSING_FILE_PAGE}`, source: 'not found\n' })
    },
  }
}
