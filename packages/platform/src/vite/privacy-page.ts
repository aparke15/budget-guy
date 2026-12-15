import { readFileSync } from 'node:fs'
import type { Plugin } from 'vite'

export interface PrivacyPageOptions {
  /** Absolute paths. The HTML links the stylesheet as /privacy.css. */
  html: string
  css: string
  /** When the policy last changed, as shown on the page. */
  updated: string
  /** Where questions go. It comes from the build's environment, so it isn't committed. */
  contact?: string
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/** Fills in %UPDATED% and %CONTACT%. */
export function renderPrivacyPage(template: string, { updated, contact }: { updated: string; contact?: string }): string {
  const email = contact?.trim()
  const who = email
    ? `<a href="mailto:${escapeHtml(email)}">${escapeHtml(email)}</a>`
    : 'the developer (no contact address was set for this build)'
  // Functions, so a "$" in either value is just a "$".
  return template.replaceAll('%UPDATED%', () => escapeHtml(updated)).replaceAll('%CONTACT%', () => who)
}

/** The privacy policy at /privacy, as plain HTML: it works signed out and without the app's code. */
export function privacyPage({ html, css, updated, contact }: PrivacyPageOptions): Plugin {
  const page = () => renderPrivacyPage(readFileSync(html, 'utf8'), { updated, contact })
  const stylesheet = () => readFileSync(css, 'utf8')
  return {
    name: 'kit:privacy-page',
    generateBundle() {
      if (!contact?.trim()) this.warn('no contact address is set, so the privacy policy will not have one.')
      this.emitFile({ type: 'asset', fileName: 'privacy.html', source: page() })
      this.emitFile({ type: 'asset', fileName: 'privacy.css', source: stylesheet() })
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0]
        const isCss = path === '/privacy.css'
        if (!isCss && path !== '/privacy' && path !== '/privacy.html') return next()
        res.setHeader('content-type', isCss ? 'text/css' : 'text/html')
        res.end(isCss ? stylesheet() : page())
      })
    },
  }
}
