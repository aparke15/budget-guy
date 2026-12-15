import { build, type Rollup } from 'vite'
import { describe, expect, it } from 'vitest'
import { missingFiles } from './missing-files.ts'
import { renderPrivacyPage } from './privacy-page.ts'
import { contentSecurityPolicy, headersFile, securityHeaders, type SecurityHeadersOptions } from './security-headers.ts'

describe('security headers', () => {
  it('keep the page to its own site by default', () => {
    const csp = contentSecurityPolicy({})
    expect(csp).toContain("script-src 'self';")
    expect(csp).toContain("style-src 'self';")
    expect(csp).toContain("connect-src 'self';")
    expect(csp).not.toMatch(/unsafe|https:/)
    expect(headersFile({})).toContain('Cross-Origin-Opener-Policy: same-origin\n')
  })

  it('let the page reach its own Supabase project, over HTTP and WebSocket', () => {
    const csp = contentSecurityPolicy({ supabaseUrl: 'https://abc.supabase.co/rest/v1' })
    expect(csp).toContain("connect-src 'self' https://abc.supabase.co wss://abc.supabase.co;")
  })

  it('let Google sign-in load, and its pop-up report back, only when it is on', () => {
    const csp = contentSecurityPolicy({ googleSignIn: true })
    expect(csp).toContain("script-src 'self' https://accounts.google.com/gsi/client;")
    expect(csp).toContain('frame-src https://accounts.google.com/gsi/;')
    expect(headersFile({ googleSignIn: true })).toContain('Cross-Origin-Opener-Policy: same-origin-allow-popups\n')
  })

  it('let Turnstile load and run in its frame only when it is on', () => {
    const csp = contentSecurityPolicy({ turnstile: true })
    expect(csp).toContain("script-src 'self' https://challenges.cloudflare.com;")
    expect(csp).toContain('frame-src https://challenges.cloudflare.com;')
    // It needs nothing else: no inline styles, and no pop-up.
    expect(csp).toContain("style-src 'self';")
    expect(headersFile({ turnstile: true })).toContain('Cross-Origin-Opener-Policy: same-origin\n')
    expect(contentSecurityPolicy({ googleSignIn: true })).not.toContain('challenges.cloudflare.com')
  })

  it('allow the frames of both together', () => {
    const csp = contentSecurityPolicy({ googleSignIn: true, turnstile: true })
    expect(csp).toContain('frame-src https://accounts.google.com/gsi/ https://challenges.cloudflare.com;')
    expect(csp).toContain("script-src 'self' https://accounts.google.com/gsi/client https://challenges.cloudflare.com;")
  })

  it('change the page when they change, so a saved copy of it is fetched again', () => {
    const tags = (options?: SecurityHeadersOptions) => (securityHeaders(options).transformIndexHtml as () => unknown)()
    expect(tags()).toEqual([expect.objectContaining({ tag: 'meta' })])
    expect(tags({ googleSignIn: true })).not.toEqual(tags())
    expect(tags({ googleSignIn: true })).toEqual(tags({ googleSignIn: true }))
    expect(tags({ turnstile: true })).not.toEqual(tags())
  })

  it('fit Cloudflare’s limit of 2,000 characters a line', () => {
    const file = headersFile({
      supabaseUrl: 'https://abcdefghijklmnopqrst.supabase.co',
      googleSignIn: true,
      turnstile: true,
    })
    expect(Math.max(...file.split('\n').map((l) => l.length))).toBeLessThan(2000)
  })
})

describe('the privacy page', () => {
  const template = '<p>%UPDATED%</p><p>%CONTACT%</p>'

  it('links the contact address, escaped', () => {
    expect(renderPrivacyPage(template, { updated: '1 May 2026', contact: ' a&b@example.test ' })).toBe(
      '<p>1 May 2026</p><p><a href="mailto:a&#38;b@example.test">a&#38;b@example.test</a></p>',
    )
  })

  it('still reads well without one', () => {
    const html = renderPrivacyPage(template, { updated: '1 May 2026' })
    expect(html).toContain('the developer (no contact address was set for this build)')
    expect(html).not.toContain('%')
  })
})

describe('missing files', () => {
  it('get a 404 page in the folder the code is in, and nowhere else', async () => {
    const entry = {
      name: 'entry',
      resolveId: (id: string) => (id === 'entry' ? id : null),
      load: (id: string) => (id === 'entry' ? 'console.log(1)' : null),
    }
    const built = async (assetsDir?: string) => {
      const result = await build({
        configFile: false,
        logLevel: 'silent',
        plugins: [entry, missingFiles()],
        build: { write: false, ...(assetsDir && { assetsDir }), rollupOptions: { input: 'entry' } },
      })
      return (result as Rollup.RollupOutput).output.map((file) => file.fileName).filter((name) => name.endsWith('.html'))
    }
    // One at the top level would make Cloudflare Pages answer the app's own pages with it.
    expect(await built()).toEqual(['assets/404.html'])
    expect(await built('code')).toEqual(['code/404.html'])
  })
})
