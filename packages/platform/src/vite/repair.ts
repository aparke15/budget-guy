import { readFileSync } from 'node:fs'
import type { Plugin } from 'vite'

/** Adds /repair.js to every page, ahead of the app's own code (see repair.js). */
export function repairScript(appName: string): Plugin {
  const source = () =>
    readFileSync(new URL('./repair.js', import.meta.url), 'utf8').replaceAll('%APP%', () =>
      // Inside double-quoted strings.
      JSON.stringify(appName).slice(1, -1),
    )
  return {
    name: 'kit:repair',
    transformIndexHtml: () => [{ tag: 'script', attrs: { src: '/repair.js' }, injectTo: 'head-prepend' }],
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'repair.js', source: source() })
    },
    configureServer(server) {
      server.middlewares.use('/repair.js', (_, res) => {
        res.setHeader('content-type', 'text/javascript')
        res.end(source())
      })
    },
  }
}
