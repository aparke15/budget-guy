import type { Plugin } from 'vite'

export interface SecurityHeadersOptions {
  /** The Supabase project the app talks to. Unset: the page can only talk to its own site. */
  supabaseUrl?: string
  /** Allows Google's sign-in button and its pop-up. */
  googleSignIn?: boolean
}

const GSI = 'https://accounts.google.com/gsi/'

/**
 * The content security policy only lets the page talk to its own site, the build's own Supabase
 * project and, if it's on, Google's sign-in. Injected markup can't load scripts or send the session
 * anywhere else.
 */
export function contentSecurityPolicy({ supabaseUrl, googleSignIn = false }: SecurityHeadersOptions): string {
  const supabase = supabaseUrl ? new URL(supabaseUrl).origin : undefined
  const google = (value: string) => (googleSignIn ? [value] : [])
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': ["'self'", ...google(`${GSI}client`)],
    // Google's button styles itself inline. Scripts stay locked down, and the other rules still
    // keep styles from loading or sending anything elsewhere.
    'style-src': ["'self'", ...google(`${GSI}style`), ...google("'unsafe-inline'")],
    'img-src': ["'self'", 'data:', 'blob:'],
    'font-src': ["'self'"],
    'connect-src': ["'self'", ...(supabase ? [supabase, supabase.replace(/^http/, 'ws')] : []), ...google(GSI)],
    'frame-src': googleSignIn ? [GSI] : ["'none'"],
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

/** Writes `_headers` into the build. Cloudflare applies it to every file it serves. */
export function securityHeaders(options: SecurityHeadersOptions = {}): Plugin {
  return {
    name: 'kit:security-headers',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: '_headers', source: headersFile(options) })
    },
  }
}
