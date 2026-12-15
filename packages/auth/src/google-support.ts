const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')

/** A random nonce and its SHA-256, which is the form Google puts in the token. */
export async function makeNonce(): Promise<{ raw: string; hashed: string }> {
  const raw = hex(crypto.getRandomValues(new Uint8Array(32)))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))
  return { raw, hashed: hex(new Uint8Array(digest)) }
}

/**
 * Whether Google's pop-up can report back to this page. It can't from an app installed on a home
 * screen: the pop-up opens in a browser of its own. Those go to Google's sign-in page instead.
 */
export function popUpCanWork(): boolean {
  const standalone =
    (navigator as { standalone?: boolean }).standalone === true ||
    (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches)
  return !standalone
}
