import { createHash } from 'node:crypto'
import type { Plugin } from 'vite'

export interface SecurityHeadersOptions {
  /** The Supabase project the app talks to. Unset: the page can only talk to its own site. */
  supabaseUrl?: string
  /** Allows Google's sign-in button and its pop-up. */
  googleSignIn?: boolean
  /** Allows Cloudflare Turnstile, the check before a sign-in code is emailed. */
  turnstile?: boolean
}

const GSI = 'https://accounts.google.com/gsi/'
// Turnstile's script, and the frame its widget runs in.
const TURNSTILE = 'https://challenges.cloudflare.com'

/**
 * The content security policy only lets the page talk to its own site, the build's own Supabase
 * project and, where they're on, Google's sign-in and Turnstile. Injected markup can't load scripts
 * or send the session anywhere else.
 */
export function contentSecurityPolicy({
  supabaseUrl,
  googleSignIn = false,
  turnstile = false,
}: SecurityHeadersOptions): string {
  const supabase = supabaseUrl ? new URL(supabaseUrl).origin : undefined
  const google = (value: string) => (googleSignIn ? [value] : [])
  const frames = [...google(GSI), ...(turnstile ? [TURNSTILE] : [])]
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': ["'self'", ...google(`${GSI}client`), ...(turnstile ? [TURNSTILE] : [])],
    // Google's button styles itself inline. Scripts stay locked down, and the other rules still
    // keep styles from loading or sending anything elsewhere.
    'style-src': ["'self'", ...google(`${GSI}style`), ...google("'unsafe-inline'")],
    'img-src': ["'self'", 'data:', 'blob:'],
    'font-src': ["'self'"],
    'connect-src': ["'self'", ...(supabase ? [supabase, supabase.replace(/^http/, 'ws')] : []), ...google(GSI)],
    'frame-src': frames.length ? frames : ["'none'"],
    'worker-src': ["'self'"],
    'manifest-src': ["'self'"],
    'object-src': ["'none'"],
    'base-uri': ["'none'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
  }
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(' ')}`)
    .join('; ')
}

/** The text of a Cloudflare `_headers` file. */
export function headersFile(options: SecurityHeadersOptions): string {
  return [
    '/*',
    `  Content-Security-Policy: ${contentSecurityPolicy(options)}`,
    '  X-Frame-Options: DENY',
    '  X-Content-Type-Options: nosniff',
    '  Referrer-Policy: no-referrer',
    '  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    // Google's sign-in pop-up has to report back to this page.
    `  Cross-Origin-Opener-Policy: ${options.googleSignIn ? 'same-origin-allow-popups' : 'same-origin'}`,
    '  Strict-Transport-Security: max-age=63072000; includeSubDomains',
    '/sw.js',
    '  Cache-Control: no-cache',
    '',
  ].join('\n')
}

/**
 * Writes `_headers` into the build. Cloudflare applies it to every file it serves.
 *
 * The service worker saves the app's page together with its headers, and only fetches it again when
 * the page itself has changed. So the page carries a hash of the headers: without it, a deploy that
 * fixes only the policy would never reach a device that already has the app.
 */
export function securityHeaders(options: SecurityHeadersOptions = {}): Plugin {
  const headers = headersFile(options)
  const hash = createHash('sha256').update(headers).digest('hex').slice(0, 12)
  return {
    name: 'kit:security-headers',
    transformIndexHtml: () => [{ tag: 'meta', attrs: { name: 'headers', content: hash }, injectTo: 'head' }],
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: '_headers', source: headers })
    },
  }
}
