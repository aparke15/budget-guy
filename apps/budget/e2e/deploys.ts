/*
 * A site of the test's own, in front of the app's server, for what a shared server can't show: a
 * new version being deployed, and the site becoming unreachable.
 *
 * Everything still comes from the real server, headers and all. After `deploy()`, the page and the
 * service worker come back changed the way a new build changes them: the page has different
 * content, and the service worker lists it with a different revision.
 */
import { createServer } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'

export type Site = {
  url: string
  /** Puts a new version of the app on the site. Pages of it carry `<meta name="deployed" content="<n>">`. */
  deploy(): void
  /** Takes the site down: connections are refused from here on. */
  stop(): Promise<void>
}

const NOT_FORWARDED = ['connection', 'content-encoding', 'content-length', 'transfer-encoding', 'etag', 'last-modified']
const PAGE_REVISION = /(\{url:"index\.html",revision:")[^"]+("\})/

export async function startSite(upstream: string): Promise<Site> {
  let version = 0
  const sockets = new Set<Socket>()

  const server = createServer((incoming, outgoing) => {
    void (async () => {
      const headers = new Headers()
      for (const [name, value] of Object.entries(incoming.headers)) {
        // The copy the browser has is from before the deploy, so never let the server say "unchanged".
        if (typeof value === 'string' && !['host', 'connection', 'if-none-match', 'if-modified-since'].includes(name)) headers.set(name, value)
      }
      const response = await fetch(new URL(incoming.url ?? '/', upstream), { method: incoming.method, headers, redirect: 'manual' })
      let body: string | Buffer = Buffer.from(await response.arrayBuffer())

      if (version > 0) {
        const text = body.toString('utf8')
        if (text.includes('<div id="root">')) body = text.replace('</head>', `<meta name="deployed" content="${version}" /></head>`)
        if (new URL(incoming.url ?? '/', upstream).pathname === '/sw.js') {
          if (!PAGE_REVISION.test(text)) throw new Error("sw.js doesn't list index.html the way e2e/deploys.ts expects")
          body = text.replace(PAGE_REVISION, `$1deployed-${version}$2`)
        }
      }
      for (const [name, value] of response.headers) {
        if (!NOT_FORWARDED.includes(name)) outgoing.setHeader(name, name === 'location' ? value.replace(upstream, '') : value)
      }
      outgoing.writeHead(response.status).end(body)
    })().catch((error: unknown) => {
      outgoing.writeHead(502, { 'content-type': 'text/plain' }).end(String(error))
    })
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))

  let stopped: Promise<void> | undefined
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    deploy: () => void (version += 1),
    stop: () =>
      (stopped ??= new Promise((resolve) => {
        server.close(() => resolve())
        for (const socket of sockets) socket.destroy()
      })),
  }
}
