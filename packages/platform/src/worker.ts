/*
 * The Cloudflare Worker in front of an app's static files. Files, and pages opened by a browser,
 * are served without running it. It runs when a request matches no file and isn't a navigation.
 *
 * Without it, `not_found_handling: "single-page-application"` answers every unmatched path with
 * index.html and "200 OK", a missing chunk included. A device updating while a deploy is still
 * arriving would then save that page in place of the app's code, and open to a blank screen.
 */
interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url)
    const isFile = pathname.slice(pathname.lastIndexOf('/')).includes('.')
    if (!isFile) return env.ASSETS.fetch(request)
    return new Response('not found', {
      status: 404,
      headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
    })
  },
}
