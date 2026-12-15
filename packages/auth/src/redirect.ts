const ERROR_PARAMS = ['error', 'error_code', 'error_description']

const BY_CODE: Record<string, string> = {
  access_denied: 'google sign-in was cancelled.',
  otp_expired: 'that sign-in link has expired or was already used. ask for a new code.',
  bad_oauth_state: 'that sign-in took too long or was started somewhere else. try again.',
  bad_oauth_callback: 'that sign-in took too long or was started somewhere else. try again.',
  flow_state_not_found: 'that sign-in took too long or was started somewhere else. try again.',
  flow_state_expired: 'that sign-in took too long or was started somewhere else. try again.',
  signup_disabled: "new accounts aren't being taken right now.",
  user_banned: 'this account has been blocked.',
  provider_disabled: "signing in with google isn't turned on.",
}

function describe(params: URLSearchParams): string | null {
  const code = params.get('error_code')
  const error = params.get('error')
  if (!code && !error && !params.get('error_description')) return null
  // The description is never shown: a link can carry any text its sender likes.
  return BY_CODE[code ?? ''] ?? BY_CODE[error ?? ''] ?? "sign-in didn't finish. try again."
}

const address = (location: Location, query: URLSearchParams, hash: string) => {
  const search = query.toString()
  return `${location.pathname}${search ? `?${search}` : ''}${hash}`
}

/**
 * Reads the error a failed sign-in leaves in the address (the query string with PKCE, the hash from
 * an older link), says it in plain words and takes it out of the address. Call it before the
 * Supabase client is made, so the client never sees the error either.
 */
export function takeRedirectError(location: Location = window.location, history: History = window.history): string | null {
  const query = new URLSearchParams(location.search)
  const hash = new URLSearchParams(location.hash.replace(/^#/, ''))
  const message = describe(query) ?? describe(hash)
  if (!message) return null
  // A hash with no error in it is the page's own, and stays exactly as it is.
  const hadError = ERROR_PARAMS.some((name) => hash.has(name))
  for (const name of ERROR_PARAMS) {
    query.delete(name)
    hash.delete(name)
  }
  const fragment = hadError ? (hash.size ? `#${hash}` : '') : location.hash
  history.replaceState(history.state, '', address(location, query, fragment))
  return message
}

/**
 * Takes a sign-in code the client couldn't use out of the address. That happens when the link in
 * the email is opened in a different browser from the one that asked for it. Returns whether there
 * was one.
 */
export function takeUnusedCode(location: Location = window.location, history: History = window.history): boolean {
  const query = new URLSearchParams(location.search)
  if (!query.has('code')) return false
  query.delete('code')
  history.replaceState(history.state, '', address(location, query, location.hash))
  return true
}
