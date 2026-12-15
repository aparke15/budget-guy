import { describe, expect, it } from 'vitest'
import worker from './worker.ts'

// What the assets binding does for a path with no file, in single-page-application mode.
const env = { ASSETS: { fetch: async () => new Response('<h1>app</h1>') } }
const get = (path: string) => worker.fetch(new Request(`https://example.test${path}`), env)

describe('a request that matches no file', () => {
  it.each(['/accounts', '/accounts/8c1f', '/plan?month=2026-12', '/more?from=a.b'])('%s gets the app', async (path) => {
    const response = await get(path)
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('<h1>app</h1>')
  })

  it.each(['/assets/plan-8c1f2a.js', '/assets/index-99.css', '/old.webmanifest'])('%s is a 404', async (path) => {
    const response = await get(path)
    expect(response.status).toBe(404)
    expect(response.headers.get('cache-control')).toBe('no-store')
  })
})
