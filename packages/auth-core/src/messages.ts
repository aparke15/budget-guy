/*
 * What went wrong, in plain words. Nothing the server or the address bar says is shown as it is:
 * server messages are written for developers, and anyone can put text in a link.
 */

const OFFLINE = "couldn't reach the server. check your connection and try again."

const BY_CODE: Record<string, string> = {
  otp_expired: "that code is wrong or has expired. check it, or ask for a new one.",
  otp_disabled: "signing in by email isn't turned on.",
  email_provider_disabled: "signing in by email isn't turned on.",
  over_email_send_rate_limit: 'too many emails have been sent. wait a few minutes and try again.',
  over_request_rate_limit: 'too many tries. wait a minute and try again.',
  captcha_failed: "the check that you're a person didn't pass. try again.",
  email_address_not_authorized: "this app can't send email to that address yet.",
  signup_disabled: "new accounts aren't being taken right now.",
  user_banned: 'this account has been blocked.',
  provider_disabled: "signing in with google isn't turned on.",
  oauth_provider_not_supported: "signing in with google isn't turned on.",
  request_timeout: OFFLINE,
}

interface Failure {
  name?: unknown
  code?: unknown
  status?: unknown
}

/**
 * Says why a sign-in step failed. `fallback` covers what has no better explanation, and `here` what
 * a code means for this step alone.
 */
export function explain(error: unknown, fallback: string, here: Record<string, string> = {}): string {
  const { name, code, status } = (error ?? {}) as Failure
  // supabase-js's name for a request that never got an answer, or got a 502, 503 or 504.
  if (name === 'AuthRetryableFetchError' || error instanceof TypeError) return OFFLINE
  if (typeof code === 'string') {
    const known = here[code] ?? BY_CODE[code]
    if (known) return known
  }
  if (status === 429) return 'too many tries. wait a minute and try again.'
  return fallback
}

/** A sign-in step's answer: it worked, or why it didn't. */
export type Result = { ok: true } | { ok: false; message: string }

export const ok: Result = { ok: true }
export const failed = (message: string): Result => ({ ok: false, message })
